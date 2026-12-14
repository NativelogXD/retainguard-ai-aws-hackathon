"""Strict Pydantic v2 data contracts for RetainGuard AI.

Why strict schemas matter (Tokyo Lectures 3, 4, 6 & amazon-bedrock security rules):
- Agent-generated tool arguments and user inputs are treated as untrusted input.
- Validating ranges here prevents out-of-bounds discounts, negative budgets, or
  malformed account IDs from ever reaching DynamoDB or SageMaker.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator


class B2BAccount(BaseModel):
    """Synthetic B2B account record loaded from DynamoDB RetainGuardAccounts."""

    account_id: str = Field(..., pattern=r"^ACC-\d{4}$")
    company_alias: str = Field(..., min_length=1, max_length=100)
    plan_tier: Literal["Starter", "Growth", "Enterprise"]
    arr_usd: float = Field(..., gt=0)
    tenure_months: int = Field(..., ge=1, le=120)
    usage_drop_pct: float = Field(..., ge=0.0, le=100.0)
    open_tickets: int = Field(..., ge=0, le=100)
    sla_breaches: int = Field(..., ge=0, le=50)
    payment_delay_days: int = Field(..., ge=0, le=180)
    max_discount_policy_pct: int = Field(..., ge=0, le=50)


class SimulationInput(BaseModel):
    """Validated parameters for a counterfactual SageMaker retention simulation."""

    account_id: str = Field(..., pattern=r"^ACC-\d{4}$")
    discount_offered_pct: int = Field(default=0, ge=0, le=50)
    priority_support_offered: Literal[0, 1] = Field(default=0)
    contract_extension_days: Literal[0, 15, 30] = Field(default=0)


class ScenarioOutcome(BaseModel):
    """Deterministic financial and ML output of a single What-If scenario."""

    label: str
    discount_offered_pct: int
    priority_support_offered: int
    contract_extension_days: int
    churn_probability: float = Field(..., ge=0.0, le=1.0)
    risk_reduction_pct_pts: float
    expected_arr_saved_usd: float
    incentive_cost_usd: float
    net_value_usd: float
    policy_compliant: bool


class VerifierResult(BaseModel):
    """Independent deterministic audit result (Tokyo Lecture 4 reason-before-verdict)."""

    reason: str
    verdict: Literal["pass", "fail", "unsure"]
    policy_violations: list[str] = Field(default_factory=list)
    missing_citations: list[str] = Field(default_factory=list)


class DraftActionInput(BaseModel):
    """Validated payload to record a pending HITL recommendation in RetainGuardActions."""

    account_id: str = Field(..., pattern=r"^ACC-\d{4}$")
    recommended_offer: str = Field(..., min_length=5, max_length=300)
    discount_pct: int = Field(..., ge=0, le=50)
    priority_support: bool = False
    contract_extension_days: Literal[0, 15, 30] = 0
    expected_arr_saved_usd: float = Field(..., ge=0.0)
    net_value_usd: float


class CopilotRequest(BaseModel):
    """HTTP request contract for POST /copilot."""

    account_id: str = Field(..., pattern=r"^ACC-\d{4}$")
    question: str = Field(
        default="Analiza el riesgo de churn y propone el mejor plan de retencion dentro de politica.",
        min_length=3,
        max_length=500,
    )
    budget_limit_usd: float | None = Field(default=None, gt=0, le=100000)

    @field_validator("question")
    @classmethod
    def strip_question(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("Question must contain at least 3 non-whitespace characters.")
        return cleaned


class ApprovalRequest(BaseModel):
    """HTTP request contract for POST /approve (Human-in-the-Loop write boundary)."""

    action_id: str = Field(..., min_length=4, max_length=80)
    created_at: str = Field(..., min_length=10, max_length=40)
    decision: Literal["APPROVED", "REJECTED"]
    reviewer_note: str = Field(default="", max_length=250)


class ObservabilityTelemetry(BaseModel):
    """4-layer observability & FinOps payload returned to UI and logged to CloudWatch."""

    request_id: str
    latency_ms: int
    cache_status: Literal["HIT", "MISS"]
    input_tokens: int = 0
    output_tokens: int = 0
    estimated_cost_usd: float = 0.0
    tool_calls_count: int = 0
    tool_error_count: int = 0
    verifier_verdict: Literal["pass", "fail", "unsure"]
    bundle_version: str


class CopilotResponse(BaseModel):
    """Structured response contract for POST /copilot."""

    account: B2BAccount
    risk_level: Literal["ALTO", "MEDIO", "BAJO"]
    base_churn_probability: float
    scenarios: list[ScenarioOutcome]
    recommendation_markdown: str
    pending_action_id: str | None = None
    pending_action_created_at: str | None = None
    verifier: VerifierResult
    telemetry: ObservabilityTelemetry
