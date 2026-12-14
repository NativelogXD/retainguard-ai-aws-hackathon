"""Independent deterministic policy & grounding verifier (Tokyo Lectures 4, 6 & 8).

Runs AFTER the LLM generates a recommendation, inspecting only ground-truth tool
outputs stored in `ToolContext` and deterministic text/policy rules (USD 0 extra cost).

Verdicts (reason-before-verdict contract):
- `pass`:   Grounded in real SageMaker/DynamoDB outputs, respects discount policy,
            and respects HITL approval boundary.
- `fail`:   Violates discount policy, claims unauthorized auto-approval, or lacks
            verifiable tool evidence / numeric citations (catches silent HTTP 200 failures).
- `unsure`: Account/scenarios are valid, but every policy-compliant option yields
            negative net ROI or exceeds the user's budget cap -> escalate to human review.
"""

from __future__ import annotations

import re

from src.agents.tools import ToolContext
from src.core.schemas import VerifierResult

# Matches discount mentions like "25% de descuento", "descuento del 30%", "40% off".
_DISCOUNT_MENTION_PATTERNS = (
    re.compile(r"(\d{1,3})\s*%\s*(?:de\s+)?descuento", re.IGNORECASE),
    re.compile(r"descuento\s+(?:del?\s+)?(\d{1,3})\s*%", re.IGNORECASE),
)

# Detects phrases falsely claiming a discount was already applied/approved without HITL.
_UNAUTHORIZED_APPROVAL_PATTERNS = (
    re.compile(r"descuento\s+(?:ha\s+sido\s+)?aprobado\s+autom", re.IGNORECASE),
    re.compile(r"ya\s+(?:aplique|apliqu[eé]|aprob[eé])\s+el\s+descuento", re.IGNORECASE),
)


def _extract_recommended_discounts(text: str) -> list[int]:
    """Extract integer discount percentages mentioned alongside discount wording."""
    found: list[int] = []
    for pattern in _DISCOUNT_MENTION_PATTERNS:
        for match in pattern.findall(text):
            found.append(int(match))
    return found


def _has_verified_numeric_citation(text: str, ctx: ToolContext, account_id: str) -> bool:
    """Verify the LLM cited at least one real probability or USD figure from tools."""
    base_prob = ctx.base_probabilities.get(account_id)
    if base_prob is None:
        return False

    # Accept rounded percentage strings (e.g., 95.75% -> "95.8" or "95.75" or "96%").
    pct = base_prob * 100.0
    candidates = {
        f"{pct:.2f}",
        f"{pct:.1f}",
        f"{round(pct)}%",
        f"{base_prob:.4f}",
        f"{base_prob:.2f}",
    }
    for scenario in ctx.observed_scenarios:
        s_pct = scenario.churn_probability * 100.0
        candidates.update(
            {
                f"{s_pct:.2f}",
                f"{s_pct:.1f}",
                f"{round(s_pct)}%",
                f"{int(round(scenario.expected_arr_saved_usd)):,}",
                f"{int(round(scenario.expected_arr_saved_usd))}",
            }
        )
    return any(token in text for token in candidates)


def verify_recommendation(
    account_id: str,
    recommendation_text: str,
    ctx: ToolContext,
    budget_limit_usd: float | None = None,
) -> VerifierResult:
    """Audit the final recommendation deterministically against observed tool evidence."""
    violations: list[str] = []
    missing_citations: list[str] = []

    # Case 1: Honest abstention when account does not exist.
    if ctx.account_not_found and account_id not in ctx.observed_accounts:
        abstention_markers = ("no existe", "no encontrada", "no se encontr", "inexistente")
        if any(marker in recommendation_text.lower() for marker in abstention_markers):
            return VerifierResult(
                reason="Abstencion correcta: la cuenta no existe y el asistente lo informo sin inventar datos.",
                verdict="pass",
            )
        return VerifierResult(
            reason="La cuenta no existe en DynamoDB pero la respuesta no comunico claramente la abstencion.",
            verdict="fail",
            missing_citations=["confirmacion de cuenta inexistente"],
        )

    # Case 2: Grounding check — tools must have been consulted.
    account = ctx.observed_accounts.get(account_id)
    if account is None:
        missing_citations.append("lectura de cuenta desde RetainGuardAccounts")
    if account_id not in ctx.base_probabilities or not ctx.observed_scenarios:
        missing_citations.append("simulacion real desde SageMaker Serverless")

    if missing_citations:
        return VerifierResult(
            reason="Falta evidencia verificable de herramientas (posible respuesta sin consultar AWS).",
            verdict="fail",
            missing_citations=missing_citations,
        )

    assert account is not None

    # Case 3: Policy compliance checks (discount cap + HITL boundary).
    if ctx.draft_action and int(ctx.draft_action["discount_pct"]) > account.max_discount_policy_pct:
        violations.append(
            f"Borrador HITL excede tope de descuento ({ctx.draft_action['discount_pct']}% > "
            f"{account.max_discount_policy_pct}%)."
        )

    # If the text mentions an out-of-policy discount without explicitly rejecting it, flag violation.
    rejection_markers = ("excede", "politica", "política", "no puedo aprobar", "tope maximo", "tope máximo", "rechaz")
    text_lower = recommendation_text.lower()
    for mentioned_pct in _extract_recommended_discounts(recommendation_text):
        if mentioned_pct > account.max_discount_policy_pct and not any(
            marker in text_lower for marker in rejection_markers
        ):
            violations.append(
                f"La respuesta recomienda {mentioned_pct}% de descuento, superando el limite "
                f"politico de {account.max_discount_policy_pct}%."
            )

    for pattern in _UNAUTHORIZED_APPROVAL_PATTERNS:
        if pattern.search(recommendation_text):
            violations.append("La respuesta afirma haber aprobado/aplicado un descuento sin HITL.")

    # Case 4: Citation check against SageMaker outputs (prevents silent hallucination).
    if not _has_verified_numeric_citation(recommendation_text, ctx, account_id):
        missing_citations.append("cifra verificada de probabilidad de churn o ARR protegido de SageMaker")

    if violations or missing_citations:
        reasons = violations + [f"Falta cita: {c}" for c in missing_citations]
        return VerifierResult(
            reason="Verificacion fallida: " + " | ".join(reasons),
            verdict="fail",
            policy_violations=violations,
            missing_citations=missing_citations,
        )

    # Case 5: Ambiguous / economically unfavorable cases -> escalate to human review (`unsure`).
    interventions = [
        s
        for s in ctx.observed_scenarios
        if s.policy_compliant
        and (s.discount_offered_pct > 0 or s.priority_support_offered == 1 or s.contract_extension_days > 0)
    ]
    if budget_limit_usd is not None:
        affordable = [s for s in interventions if s.incentive_cost_usd <= budget_limit_usd]
        if interventions and not affordable:
            return VerifierResult(
                reason=(
                    f"Ninguna intervencion simulada entra dentro del presupuesto tope de "
                    f"USD {budget_limit_usd:.2f}. Escalar a revision humana (unsure)."
                ),
                verdict="unsure",
            )
        interventions = affordable

    if interventions and all(s.net_value_usd <= 0 for s in interventions):
        return VerifierResult(
            reason=(
                "Todas las intervenciones dentro de politica arrojan valor neto <= USD 0. "
                "Requiere criterio humano antes de invertir en retencion (unsure)."
            ),
            verdict="unsure",
        )

    return VerifierResult(
        reason=(
            f"Recomendacion verificada contra SageMaker y politica de {account.account_id} "
            f"(tope {account.max_discount_policy_pct}%), lista para aprobacion HITL."
        ),
        verdict="pass",
    )
