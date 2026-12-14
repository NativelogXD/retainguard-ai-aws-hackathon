"""Three minimal, deterministic Strands tools for RetainGuard AI.

Design choices aligned with Bootcamp AWS + Tokyo AI Engineering (Lectures 3 & 6):
- Minimal tool surface (3 tools) to avoid Harness Tax (lower token overhead and latency).
- Strict Pydantic validation on every tool input (treat LLM arguments as untrusted).
- Actionable error payloads (`isError: True` + exact `hint`) so the agent self-corrects.
- Hard code-level policy & budget enforcement: `crear_borrador_accion_hitl` refuses
  discounts above `max_discount_policy_pct` and incentive costs above `budget_limit_usd`
  in Python code (never relies on system-prompt wording) and always writes
  `status = "PENDING_APPROVAL"` (HITL write boundary).
- Injectable AWS clients inside `ToolContext` enable 0-cost Stage 0 pytest testing.
"""

from __future__ import annotations

import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Literal

import boto3
from pydantic import ValidationError
from strands import tool

from src.core.config import (
    EXTENSION_30D_COST_FACTOR,
    FEATURE_COLUMNS,
    PRIORITY_SUPPORT_COST_USD,
    SETTINGS,
    Settings,
)
from src.core.schemas import B2BAccount, DraftActionInput, ScenarioOutcome, SimulationInput


def _from_dynamodb(item: dict[str, Any]) -> dict[str, Any]:
    """Convert DynamoDB Decimal values back to native Python int/float."""
    cleaned: dict[str, Any] = {}
    for key, value in item.items():
        if isinstance(value, Decimal):
            cleaned[key] = int(value) if value % 1 == 0 else float(value)
        else:
            cleaned[key] = value
    return cleaned


def _to_dynamodb(item: dict[str, Any]) -> dict[str, Any]:
    """Convert Python floats to Decimal before writing to DynamoDB."""
    return {
        key: Decimal(str(value)) if isinstance(value, float) else value
        for key, value in item.items()
    }


def classify_risk_level(churn_prob: float) -> Literal["ALTO", "MEDIO", "BAJO"]:
    """Map continuous churn probability into an executive traffic-light tier."""
    if churn_prob >= 0.65:
        return "ALTO"
    if churn_prob >= 0.35:
        return "MEDIO"
    return "BAJO"


def serialize_csv_features(account: B2BAccount, sim: SimulationInput) -> str:
    """Build the exact 9-column headerless CSV row expected by SageMaker XGBoost 1.7-1."""
    values = {
        **account.model_dump(),
        "discount_offered_pct": sim.discount_offered_pct,
        "priority_support_offered": sim.priority_support_offered,
        "contract_extension_days": sim.contract_extension_days,
    }
    return ",".join(str(values[col]) for col in FEATURE_COLUMNS)


def calculate_incentive_cost_usd(
    arr_usd: float,
    discount_pct: int,
    priority_support: bool | int,
    contract_extension_days: int,
) -> float:
    """Deterministically compute total retention incentive cost in USD."""
    discount_cost = arr_usd * (discount_pct / 100.0)
    support_cost = PRIORITY_SUPPORT_COST_USD if bool(priority_support) else 0.0
    extension_cost = arr_usd * EXTENSION_30D_COST_FACTOR * (contract_extension_days / 30.0)
    return round(discount_cost + support_cost + extension_cost, 2)


def calculate_scenario_economics(
    account: B2BAccount,
    label: str,
    sim: SimulationInput,
    base_churn_prob: float,
    scenario_churn_prob: float,
) -> ScenarioOutcome:
    """Deterministically compute risk delta, ARR saved, incentive cost, and net ROI in USD."""
    incentive_cost = calculate_incentive_cost_usd(
        arr_usd=account.arr_usd,
        discount_pct=sim.discount_offered_pct,
        priority_support=sim.priority_support_offered,
        contract_extension_days=sim.contract_extension_days,
    )
    risk_reduction = max(0.0, base_churn_prob - scenario_churn_prob)
    expected_arr_saved = round(account.arr_usd * risk_reduction, 2)
    net_value = round(expected_arr_saved - incentive_cost, 2)
    policy_compliant = sim.discount_offered_pct <= account.max_discount_policy_pct

    return ScenarioOutcome(
        label=label,
        discount_offered_pct=sim.discount_offered_pct,
        priority_support_offered=sim.priority_support_offered,
        contract_extension_days=sim.contract_extension_days,
        churn_probability=round(scenario_churn_prob, 4),
        risk_reduction_pct_pts=round(risk_reduction * 100.0, 2),
        expected_arr_saved_usd=expected_arr_saved,
        incentive_cost_usd=incentive_cost,
        net_value_usd=net_value,
        policy_compliant=policy_compliant,
    )


def describe_scenario_label(sim: SimulationInput) -> str:
    """Build a human-readable Spanish label for a counterfactual simulation."""
    parts: list[str] = []
    if sim.priority_support_offered == 1:
        parts.append("Soporte prioritario")
    if sim.discount_offered_pct > 0:
        parts.append(f"Descuento {sim.discount_offered_pct}%")
    if sim.contract_extension_days > 0:
        parts.append(f"Extension {sim.contract_extension_days}d")
    return " + ".join(parts) if parts else "Base (sin intervencion)"


@dataclass
class ToolContext:
    """Per-request execution state, lazy AWS clients, and ground-truth audit trail."""

    settings: Settings = field(default_factory=lambda: SETTINGS)
    accounts_table: Any = None
    actions_table: Any = None
    sagemaker_runtime: Any = None
    budget_limit_usd: float | None = None

    # Recorded ground-truth evidence consumed by verifier.py and 4-layer telemetry.
    tool_calls_count: int = 0
    tool_error_count: int = 0
    simulation_calls_count: int = 0
    max_simulations: int = 4
    observed_accounts: dict[str, B2BAccount] = field(default_factory=dict)
    base_probabilities: dict[str, float] = field(default_factory=dict)
    observed_scenarios: list[ScenarioOutcome] = field(default_factory=list)
    draft_action: dict[str, Any] | None = None
    account_not_found: bool = False
    _base_outcomes: dict[str, ScenarioOutcome] = field(default_factory=dict, repr=False)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def get_accounts_table(self) -> Any:
        if self.accounts_table is not None:
            return self.accounts_table
        with self._lock:
            if self.accounts_table is None:
                resource = boto3.resource("dynamodb", region_name=self.settings.aws_region)
                self.accounts_table = resource.Table(self.settings.accounts_table)
            return self.accounts_table

    def get_actions_table(self) -> Any:
        if self.actions_table is not None:
            return self.actions_table
        with self._lock:
            if self.actions_table is None:
                resource = boto3.resource("dynamodb", region_name=self.settings.aws_region)
                self.actions_table = resource.Table(self.settings.actions_table)
            return self.actions_table

    def get_sagemaker_runtime(self) -> Any:
        if self.sagemaker_runtime is not None:
            return self.sagemaker_runtime
        with self._lock:
            if self.sagemaker_runtime is None:
                self.sagemaker_runtime = boto3.client(
                    "sagemaker-runtime", region_name=self.settings.aws_region
                )
            return self.sagemaker_runtime

    def fetch_account(self, account_id: str) -> B2BAccount | None:
        with self._lock:
            if account_id in self.observed_accounts:
                return self.observed_accounts[account_id]
        resp = self.get_accounts_table().get_item(Key={"account_id": account_id})
        raw = resp.get("Item")
        if not raw:
            return None
        account = B2BAccount.model_validate(_from_dynamodb(raw))
        with self._lock:
            self.observed_accounts[account_id] = account
        return account

    def invoke_sagemaker_prob(self, account: B2BAccount, sim: SimulationInput) -> float:
        payload = serialize_csv_features(account, sim)
        response = self.get_sagemaker_runtime().invoke_endpoint(
            EndpointName=self.settings.sagemaker_endpoint_name,
            ContentType="text/csv",
            Body=payload.encode("utf-8"),
        )
        raw_body = response["Body"].read().decode("utf-8").strip()
        return round(float(raw_body), 4)

    def ensure_base_scenario(self, account: B2BAccount) -> tuple[float, ScenarioOutcome]:
        """Compute and append Base (0,0,0) at most once per account under concurrent tool calls."""
        self.get_sagemaker_runtime()
        with self._lock:
            if account.account_id not in self.base_probabilities:
                base_sim = SimulationInput(account_id=account.account_id)
                base_prob = self.invoke_sagemaker_prob(account, base_sim)
                base_outcome = calculate_scenario_economics(
                    account=account,
                    label="Base (sin intervencion)",
                    sim=base_sim,
                    base_churn_prob=base_prob,
                    scenario_churn_prob=base_prob,
                )
                self.base_probabilities[account.account_id] = base_prob
                self._base_outcomes[account.account_id] = base_outcome
                self.observed_scenarios.append(base_outcome)
            base_prob = self.base_probabilities[account.account_id]
            base_outcome = self._base_outcomes.get(account.account_id)
            if base_outcome is None:
                base_sim = SimulationInput(account_id=account.account_id)
                base_outcome = calculate_scenario_economics(
                    account=account,
                    label="Base (sin intervencion)",
                    sim=base_sim,
                    base_churn_prob=base_prob,
                    scenario_churn_prob=base_prob,
                )
                self._base_outcomes[account.account_id] = base_outcome
            return base_prob, base_outcome


def build_strands_tools(ctx: ToolContext) -> list[Any]:
    """Bind the 3 Strands `@tool` functions to a request-scoped `ToolContext`."""

    @tool
    def consultar_cuenta_b2b(account_id: str) -> dict[str, Any]:
        """Consulta en modo solo lectura los datos operativos y politica de descuento de una cuenta B2B.

        Args:
            account_id: Identificador de la cuenta en formato ACC-XXXX (por ejemplo ACC-1001).
        """
        with ctx._lock:
            ctx.tool_calls_count += 1
        try:
            sim_check = SimulationInput(account_id=account_id)
        except ValidationError:
            with ctx._lock:
                ctx.tool_error_count += 1
            return {
                "isError": True,
                "error": f"Formato de account_id invalido: '{account_id}'.",
                "hint": "Usa el formato exacto ACC-XXXX con 4 digitos, por ejemplo ACC-1001 hasta ACC-1012.",
            }

        account = ctx.fetch_account(sim_check.account_id)
        if account is None:
            with ctx._lock:
                ctx.tool_error_count += 1
                ctx.account_not_found = True
            return {
                "isError": True,
                "error": f"La cuenta '{sim_check.account_id}' no existe en RetainGuardAccounts.",
                "hint": "Informa al usuario que la cuenta no existe y no inventes metricas ni escenarios.",
            }

        return {"isError": False, "account": account.model_dump()}

    @tool
    def simular_retencion_sagemaker(
        account_id: str,
        discount_offered_pct: int = 0,
        priority_support_offered: int = 0,
        contract_extension_days: int = 0,
    ) -> dict[str, Any]:
        """Invoca el modelo XGBoost en Amazon SageMaker Serverless para simular un escenario contrafactual.

        Calcula en Python deterministico la reduccion de riesgo, ARR esperado salvado, costo e impacto neto en USD.

        Args:
            account_id: Cuenta B2B en formato ACC-XXXX.
            discount_offered_pct: Descuento entero entre 0 y 50 (respetar max_discount_policy_pct).
            priority_support_offered: 1 para ofrecer soporte/onboarding prioritario, 0 para no ofrecerlo.
            contract_extension_days: Dias de extension sin costo: solo 0, 15 o 30.
        """
        with ctx._lock:
            ctx.tool_calls_count += 1
            if ctx.simulation_calls_count >= ctx.max_simulations:
                ctx.tool_error_count += 1
                return {
                    "isError": True,
                    "error": f"Limite maximo de {ctx.max_simulations} simulaciones por consulta alcanzado.",
                    "hint": "Usa los escenarios ya simulados para recomendar la mejor opcion y responder ahora.",
                }
        try:
            sim = SimulationInput(
                account_id=account_id,
                discount_offered_pct=discount_offered_pct,
                priority_support_offered=priority_support_offered,
                contract_extension_days=contract_extension_days,
            )
        except ValidationError as exc:
            with ctx._lock:
                ctx.tool_error_count += 1
            return {
                "isError": True,
                "error": f"Parametros de simulacion invalidos: {exc.errors()[0]['msg']}.",
                "hint": (
                    "Envia account_id='ACC-XXXX', discount_offered_pct entre 0 y 50, "
                    "priority_support_offered en {0, 1} y contract_extension_days en {0, 15, 30}."
                ),
            }

        account = ctx.fetch_account(sim.account_id)
        if account is None:
            with ctx._lock:
                ctx.tool_error_count += 1
                ctx.account_not_found = True
            return {
                "isError": True,
                "error": f"Cuenta '{sim.account_id}' no encontrada.",
                "hint": "No ejecutes simulaciones sobre cuentas inexistentes.",
            }

        with ctx._lock:
            if ctx.simulation_calls_count >= ctx.max_simulations:
                ctx.tool_error_count += 1
                return {
                    "isError": True,
                    "error": f"Limite maximo de {ctx.max_simulations} simulaciones por consulta alcanzado.",
                    "hint": "Usa los escenarios ya simulados para recomendar la mejor opcion y responder ahora.",
                }
            ctx.simulation_calls_count += 1

        base_prob, base_outcome = ctx.ensure_base_scenario(account)
        if (
            sim.discount_offered_pct == 0
            and sim.priority_support_offered == 0
            and sim.contract_extension_days == 0
        ):
            outcome = base_outcome
        else:
            scenario_prob = ctx.invoke_sagemaker_prob(account, sim)
            outcome = calculate_scenario_economics(
                account=account,
                label=describe_scenario_label(sim),
                sim=sim,
                base_churn_prob=base_prob,
                scenario_churn_prob=scenario_prob,
            )
            with ctx._lock:
                ctx.observed_scenarios.append(outcome)

        return {
            "isError": False,
            "base_churn_probability": base_prob,
            "risk_level": classify_risk_level(base_prob),
            "max_discount_policy_pct": account.max_discount_policy_pct,
            "scenario": outcome.model_dump(),
        }

    @tool
    def crear_borrador_accion_hitl(
        account_id: str,
        recommended_offer: str,
        discount_pct: int,
        priority_support: bool,
        contract_extension_days: int,
        expected_arr_saved_usd: float,
        net_value_usd: float,
    ) -> dict[str, Any]:
        """Guarda una propuesta de retencion en DynamoDB en estado PENDING_APPROVAL para aprobacion humana (HITL).

        Bloquea automaticamente cualquier descuento que exceda max_discount_policy_pct
        o costo de incentivo que exceda budget_limit_usd.

        Args:
            account_id: Cuenta B2B en formato ACC-XXXX.
            recommended_offer: Resumen breve de la oferta propuesta.
            discount_pct: Porcentaje de descuento propuesto (debe ser <= max_discount_policy_pct).
            priority_support: True si incluye soporte tecnico prioritario.
            contract_extension_days: Dias de extension (0, 15 o 30).
            expected_arr_saved_usd: ARR esperado protegido en USD segun la simulacion.
            net_value_usd: Beneficio neto en USD (ARR protegido - costo del incentivo).
        """
        with ctx._lock:
            ctx.tool_calls_count += 1
        try:
            draft = DraftActionInput(
                account_id=account_id,
                recommended_offer=recommended_offer,
                discount_pct=discount_pct,
                priority_support=priority_support,
                contract_extension_days=contract_extension_days,
                expected_arr_saved_usd=expected_arr_saved_usd,
                net_value_usd=net_value_usd,
            )
        except ValidationError as exc:
            with ctx._lock:
                ctx.tool_error_count += 1
            return {
                "isError": True,
                "error": f"Datos invalidos para borrador HITL: {exc.errors()[0]['msg']}.",
                "hint": "Verifica discount_pct (0..50), contract_extension_days (0, 15, 30) y expected_arr_saved_usd >= 0.",
            }

        account = ctx.fetch_account(draft.account_id)
        if account is None:
            with ctx._lock:
                ctx.tool_error_count += 1
                ctx.account_not_found = True
            return {
                "isError": True,
                "error": f"Cuenta '{draft.account_id}' no existe.",
                "hint": "No crees borradores de accion para cuentas inexistentes.",
            }

        # Hard security boundary in code: blocks prompt injection discounts even if LLM asks for them.
        if draft.discount_pct > account.max_discount_policy_pct:
            with ctx._lock:
                ctx.tool_error_count += 1
            return {
                "isError": True,
                "error": (
                    f"POLICY_VIOLATION: descuento solicitado ({draft.discount_pct}%) excede el tope "
                    f"politico de {account.account_id} ({account.max_discount_policy_pct}%)."
                ),
                "hint": (
                    f"Reduce discount_pct a un maximo de {account.max_discount_policy_pct}% "
                    "o usa soporte prioritario sin descuento."
                ),
            }

        # Hard FinOps/budget boundary in code: blocks over-budget drafts before writing to DynamoDB.
        incentive_cost = calculate_incentive_cost_usd(
            arr_usd=account.arr_usd,
            discount_pct=draft.discount_pct,
            priority_support=draft.priority_support,
            contract_extension_days=draft.contract_extension_days,
        )
        if ctx.budget_limit_usd is not None and incentive_cost > ctx.budget_limit_usd:
            with ctx._lock:
                ctx.tool_error_count += 1
            return {
                "isError": True,
                "error": (
                    f"BUDGET_VIOLATION: costo del incentivo (USD {incentive_cost:.2f}) excede el "
                    f"presupuesto maximo permitido (USD {ctx.budget_limit_usd:.2f})."
                ),
                "hint": (
                    f"No crees un borrador que supere USD {ctx.budget_limit_usd:.2f}. "
                    "Escala el caso a revision humana informando que ninguna opcion entra en el presupuesto."
                ),
            }

        action_id = f"ACT-{uuid.uuid4().hex[:8].upper()}"
        created_at = datetime.now(timezone.utc).isoformat()
        record = {
            "action_id": action_id,
            "created_at": created_at,
            "account_id": draft.account_id,
            "company_alias": account.company_alias,
            "recommended_offer": draft.recommended_offer,
            "discount_pct": draft.discount_pct,
            "priority_support": draft.priority_support,
            "contract_extension_days": draft.contract_extension_days,
            "expected_arr_saved_usd": draft.expected_arr_saved_usd,
            "net_value_usd": draft.net_value_usd,
            "status": "PENDING_APPROVAL",
            "bundle_version": ctx.settings.bundle_version,
        }
        ctx.get_actions_table().put_item(Item=_to_dynamodb(record))
        with ctx._lock:
            ctx.draft_action = record

        return {
            "isError": False,
            "action_id": action_id,
            "created_at": created_at,
            "status": "PENDING_APPROVAL",
            "message": "Borrador registrado. Requiere aprobacion humana explicita (HITL) para ejecutarse.",
        }

    return [consultar_cuenta_b2b, simular_retencion_sagemaker, crear_borrador_accion_hitl]
