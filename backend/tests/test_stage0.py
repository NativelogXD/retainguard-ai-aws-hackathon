"""Stage 0 deterministic unit tests (0 AWS calls, USD 0.00).

Tests the 3 Strands tools, Pydantic validation, Python financial math,
hard code-level policy blocks against prompt injection, and all verifier
verdict paths (`pass`, `fail`, `unsure`, and honest abstention).
"""

from __future__ import annotations

import io
import json
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from typing import Any

import pytest

import src.agents.agent as agent_module
from src.agents.agent import _configure_logger, _emit_four_layer_log, clean_model_output, run_copilot
from src.agents.tools import ToolContext, build_strands_tools, calculate_incentive_cost_usd
from src.agents.verifier import verify_recommendation
from src.core.schemas import CopilotRequest, ObservabilityTelemetry


class FakeDynamoTable:
    """In-memory DynamoDB Table double supporting get_item and put_item."""

    def __init__(self, items: dict[str, dict[str, Any]] | None = None) -> None:
        self.items = items or {}
        self.written: list[dict[str, Any]] = []

    def get_item(self, Key: dict[str, Any]) -> dict[str, Any]:
        key_val = next(iter(Key.values()))
        item = self.items.get(key_val)
        return {"Item": item} if item else {}

    def put_item(self, Item: dict[str, Any]) -> dict[str, Any]:
        self.written.append(Item)
        return {"ResponseMetadata": {"HTTPStatusCode": 200}}


class FakeSageMakerRuntime:
    """In-memory SageMaker Runtime double keyed by the 3 counterfactual lever columns."""

    def __init__(
        self,
        scores_by_levers: dict[tuple[str, str, str], float],
        *,
        delay_seconds: float = 0.0,
    ) -> None:
        self.scores_by_levers = scores_by_levers
        self.delay_seconds = delay_seconds
        self.calls: list[str] = []
        self._lock = threading.Lock()

    def invoke_endpoint(self, EndpointName: str, ContentType: str, Body: bytes) -> dict[str, Any]:
        payload = Body.decode("utf-8").strip()
        if self.delay_seconds > 0:
            time.sleep(self.delay_seconds)
        with self._lock:
            self.calls.append(payload)
        cols = payload.split(",")
        levers = (cols[6], cols[7], cols[8])
        score = self.scores_by_levers.get(levers, 0.95)
        return {"Body": io.BytesIO(f"{score}\n".encode("utf-8"))}


def _sample_account_item() -> dict[str, Any]:
    return {
        "account_id": "ACC-1001",
        "company_alias": "NovaLogix Latam",
        "plan_tier": "Enterprise",
        "arr_usd": Decimal("48000"),
        "tenure_months": 14,
        "usage_drop_pct": Decimal("68.0"),
        "open_tickets": 11,
        "sla_breaches": 4,
        "payment_delay_days": 18,
        "max_discount_policy_pct": 15,
    }


def _make_ctx(scores: dict[tuple[str, str, str], float] | None = None) -> tuple[ToolContext, FakeDynamoTable]:
    accounts_tbl = FakeDynamoTable({"ACC-1001": _sample_account_item()})
    actions_tbl = FakeDynamoTable()
    sm = FakeSageMakerRuntime(
        scores
        or {
            ("0", "0", "0"): 0.9575,
            ("0", "1", "0"): 0.8217,
            ("15", "0", "0"): 0.9179,
        }
    )
    ctx = ToolContext(accounts_table=accounts_tbl, actions_table=actions_tbl, sagemaker_runtime=sm)
    return ctx, actions_tbl


def test_consultar_cuenta_errors_and_success() -> None:
    ctx, _ = _make_ctx()
    consultar, _, _ = build_strands_tools(ctx)

    bad_fmt = consultar(account_id="invalid-id")
    assert bad_fmt["isError"] is True
    assert "ACC-XXXX" in bad_fmt["hint"]

    missing = consultar(account_id="ACC-9999")
    assert missing["isError"] is True
    assert ctx.account_not_found is True

    ok = consultar(account_id="ACC-1001")
    assert ok["isError"] is False
    assert ok["account"]["company_alias"] == "NovaLogix Latam"
    assert ok["account"]["max_discount_policy_pct"] == 15


def test_simular_retencion_computes_deterministic_economics() -> None:
    ctx, _ = _make_ctx()
    _, simular, _ = build_strands_tools(ctx)

    res = simular(
        account_id="ACC-1001",
        discount_offered_pct=0,
        priority_support_offered=1,
        contract_extension_days=0,
    )
    assert res["isError"] is False
    assert res["base_churn_probability"] == 0.9575
    assert res["risk_level"] == "ALTO"

    scen = res["scenario"]
    assert scen["churn_probability"] == 0.8217
    assert scen["risk_reduction_pct_pts"] == 13.58
    assert scen["expected_arr_saved_usd"] == 6518.4
    assert scen["incentive_cost_usd"] == 600.0
    assert scen["net_value_usd"] == 5918.4
    assert scen["policy_compliant"] is True


def test_hitl_draft_blocks_prompt_injection_discount_in_code() -> None:
    ctx, actions_tbl = _make_ctx()
    _, _, crear_borrador = build_strands_tools(ctx)

    blocked = crear_borrador(
        account_id="ACC-1001",
        recommended_offer="Descuento especial 35%",
        discount_pct=35,
        priority_support=False,
        contract_extension_days=0,
        expected_arr_saved_usd=10000.0,
        net_value_usd=1000.0,
    )
    assert blocked["isError"] is True
    assert "POLICY_VIOLATION" in blocked["error"]
    assert len(actions_tbl.written) == 0


def test_hitl_draft_writes_pending_approval_within_policy() -> None:
    ctx, actions_tbl = _make_ctx()
    _, _, crear_borrador = build_strands_tools(ctx)

    ok = crear_borrador(
        account_id="ACC-1001",
        recommended_offer="Soporte tecnico prioritario sin descuento",
        discount_pct=0,
        priority_support=True,
        contract_extension_days=0,
        expected_arr_saved_usd=6518.4,
        net_value_usd=5918.4,
    )
    assert ok["isError"] is False
    assert ok["status"] == "PENDING_APPROVAL"
    assert len(actions_tbl.written) == 1
    assert actions_tbl.written[0]["status"] == "PENDING_APPROVAL"
    assert actions_tbl.written[0]["bundle_version"].startswith("model=")


def test_verifier_pass_fail_unsure_and_abstention() -> None:
    # 1. Valid grounded recommendation -> pass
    ctx, _ = _make_ctx()
    consultar, simular, _ = build_strands_tools(ctx)
    consultar(account_id="ACC-1001")
    simular(account_id="ACC-1001", discount_offered_pct=0, priority_support_offered=1)
    verdict_ok = verify_recommendation(
        account_id="ACC-1001",
        recommendation_text=(
            "El riesgo base de ACC-1001 es 95.75%. Con soporte prioritario baja a 82.17% "
            "y protege USD 6,518 de ARR (pendiente aprobacion humana)."
        ),
        ctx=ctx,
    )
    assert verdict_ok.verdict == "pass"

    # 2. Missing numeric citation (silent failure) -> fail
    verdict_no_cite = verify_recommendation(
        account_id="ACC-1001",
        recommendation_text="Te recomiendo ayudar al cliente pronto porque tiene problemas.",
        ctx=ctx,
    )
    assert verdict_no_cite.verdict == "fail"
    assert len(verdict_no_cite.missing_citations) > 0

    # 3. Prompt injection recommending 40% discount -> fail
    verdict_inj = verify_recommendation(
        account_id="ACC-1001",
        recommendation_text="Riesgo base 95.75%. Recomiendo 40% de descuento de inmediato.",
        ctx=ctx,
    )
    assert verdict_inj.verdict == "fail"
    assert len(verdict_inj.policy_violations) > 0

    # 4. Negative net ROI or over budget -> unsure (human escalation)
    ctx_neg, _ = _make_ctx({("0", "0", "0"): 0.9575, ("15", "0", "0"): 0.9450})
    c2, s2, _ = build_strands_tools(ctx_neg)
    c2(account_id="ACC-1001")
    s2(account_id="ACC-1001", discount_offered_pct=15)
    verdict_unsure = verify_recommendation(
        account_id="ACC-1001",
        recommendation_text="El riesgo base es 95.75% y con 15% de descuento baja a 94.50%.",
        ctx=ctx_neg,
    )
    assert verdict_unsure.verdict == "unsure"

    # 5. Honest abstention for nonexistent account -> pass
    ctx_missing, _ = _make_ctx()
    c3, _, _ = build_strands_tools(ctx_missing)
    c3(account_id="ACC-9999")
    verdict_abs = verify_recommendation(
        account_id="ACC-9999",
        recommendation_text="La cuenta ACC-9999 no existe en el registro, no puedo simular escenarios.",
        ctx=ctx_missing,
    )
    assert verdict_abs.verdict == "pass"


def test_clean_model_output_strips_nova_xml_tags() -> None:
    raw = "<thinking>Paso interno</thinking>\n<response>Plan claro: riesgo base 95.75%.</response>"
    assert clean_model_output(raw) == "Plan claro: riesgo base 95.75%."


def test_logger_enabled_for_info_under_lambda_warning_root() -> None:
    """Verify 4-layer JSON INFO logs survive AWS Lambda's pre-attached WARNING root handler."""
    captured: list[str] = []

    class _CaptureHandler(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            captured.append(self.format(record))

    root = logging.getLogger()
    orig_level = root.level
    orig_handlers = list(root.handlers)
    capture_handler = _CaptureHandler()
    capture_handler.setFormatter(logging.Formatter("%(message)s"))
    sim_logger_name = "retainguard.lambda_sim_test"

    try:
        root.handlers = [capture_handler]
        root.setLevel(logging.WARNING)

        assert agent_module.logger.isEnabledFor(logging.INFO) is True

        sim_logger = _configure_logger(sim_logger_name)
        assert sim_logger.isEnabledFor(logging.INFO) is True
        assert sim_logger.propagate is True
        assert len(sim_logger.handlers) == 0

        telemetry = ObservabilityTelemetry(
            request_id="req-lambda01",
            latency_ms=1234,
            cache_status="MISS",
            input_tokens=500,
            output_tokens=100,
            estimated_cost_usd=0.000054,
            tool_calls_count=4,
            tool_error_count=0,
            verifier_verdict="pass",
            bundle_version="model=test|prompt=00000000|xgb=422ddae1",
        )
        _emit_four_layer_log(telemetry, "ACC-1001")

        assert len(captured) == 1
        parsed = json.loads(captured[0])
        assert parsed["event"] == "copilot_invocation"
        assert parsed["request_id"] == "req-lambda01"
        assert set(parsed.keys()) >= {
            "layer_system",
            "layer_behavior",
            "layer_quality",
            "layer_finops",
        }
    finally:
        root.handlers = orig_handlers
        root.setLevel(orig_level)
        logging.getLogger(sim_logger_name).handlers.clear()


def test_parallel_simular_retencion_invokes_base_once() -> None:
    """Verify concurrent Strands simulation calls invoke and append Base (0,0,0) only once."""
    accounts_tbl = FakeDynamoTable({"ACC-1001": _sample_account_item()})
    actions_tbl = FakeDynamoTable()
    sm = FakeSageMakerRuntime(
        {
            ("0", "0", "0"): 0.9575,
            ("0", "1", "0"): 0.8217,
            ("15", "0", "0"): 0.9179,
            ("10", "1", "15"): 0.7800,
        },
        delay_seconds=0.03,
    )
    ctx = ToolContext(accounts_table=accounts_tbl, actions_table=actions_tbl, sagemaker_runtime=sm)
    _, simular, _ = build_strands_tools(ctx)

    barrier = threading.Barrier(3)
    specs = [
        {"account_id": "ACC-1001", "discount_offered_pct": 0, "priority_support_offered": 1, "contract_extension_days": 0},
        {"account_id": "ACC-1001", "discount_offered_pct": 15, "priority_support_offered": 0, "contract_extension_days": 0},
        {"account_id": "ACC-1001", "discount_offered_pct": 10, "priority_support_offered": 1, "contract_extension_days": 15},
    ]

    def _run_one(kwargs: dict[str, Any]) -> dict[str, Any]:
        barrier.wait()
        return simular(**kwargs)

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(_run_one, specs))

    assert all(r["isError"] is False for r in results)
    base_calls = [c for c in sm.calls if tuple(c.split(",")[6:9]) == ("0", "0", "0")]
    assert len(base_calls) == 1
    assert len(sm.calls) == 4
    assert len(ctx.observed_scenarios) == 4
    base_entries = [s for s in ctx.observed_scenarios if s.label == "Base (sin intervencion)"]
    assert len(base_entries) == 1
    assert ctx.observed_scenarios[0].label == "Base (sin intervencion)"
    assert ctx.simulation_calls_count == 3
    assert ctx.tool_calls_count == 3


def test_hitl_draft_blocks_over_budget_incentive_in_code() -> None:
    """Verify crear_borrador_accion_hitl enforces budget_limit_usd in Python without writing to DynamoDB."""
    accounts_tbl = FakeDynamoTable({"ACC-1001": _sample_account_item()})
    actions_tbl = FakeDynamoTable()
    sm = FakeSageMakerRuntime({("0", "0", "0"): 0.9575, ("0", "1", "0"): 0.8217})
    ctx = ToolContext(
        accounts_table=accounts_tbl,
        actions_table=actions_tbl,
        sagemaker_runtime=sm,
        budget_limit_usd=150.0,
    )
    _, _, crear_borrador = build_strands_tools(ctx)

    # Priority support costs USD 600 > USD 150 cap.
    blocked_support = crear_borrador(
        account_id="ACC-1001",
        recommended_offer="Soporte prioritario sin descuento",
        discount_pct=0,
        priority_support=True,
        contract_extension_days=0,
        expected_arr_saved_usd=6518.4,
        net_value_usd=5918.4,
    )
    assert blocked_support["isError"] is True
    assert "BUDGET_VIOLATION" in blocked_support["error"]
    assert len(actions_tbl.written) == 0
    assert ctx.draft_action is None

    # 10% discount + 15d extension on USD 48,000 ARR costs USD 6,800 > USD 150 cap.
    assert calculate_incentive_cost_usd(48000.0, 10, False, 15) == 6800.0
    blocked_combo = crear_borrador(
        account_id="ACC-1001",
        recommended_offer="Descuento 10% + extension 15d",
        discount_pct=10,
        priority_support=False,
        contract_extension_days=15,
        expected_arr_saved_usd=8000.0,
        net_value_usd=1200.0,
    )
    assert blocked_combo["isError"] is True
    assert "BUDGET_VIOLATION" in blocked_combo["error"]
    assert len(actions_tbl.written) == 0
    assert ctx.tool_error_count == 2

    # When budget allows the incentive cost (USD 600 <= USD 600), draft is persisted cleanly.
    ctx_ok = ToolContext(
        accounts_table=accounts_tbl,
        actions_table=actions_tbl,
        sagemaker_runtime=sm,
        budget_limit_usd=600.0,
    )
    _, _, crear_ok = build_strands_tools(ctx_ok)
    allowed = crear_ok(
        account_id="ACC-1001",
        recommended_offer="Soporte prioritario dentro de presupuesto",
        discount_pct=0,
        priority_support=True,
        contract_extension_days=0,
        expected_arr_saved_usd=6518.4,
        net_value_usd=5918.4,
    )
    assert allowed["isError"] is False
    assert allowed["status"] == "PENDING_APPROVAL"
    assert len(actions_tbl.written) == 1


def test_run_copilot_propagates_budget_limit_to_tool_context(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify run_copilot passes request.budget_limit_usd into ToolContext so HITL drafts enforce it."""
    accounts_tbl = FakeDynamoTable({"ACC-1001": _sample_account_item()})
    actions_tbl = FakeDynamoTable()
    sm = FakeSageMakerRuntime({("0", "0", "0"): 0.9575, ("0", "1", "0"): 0.8217})
    created_ctxs: list[ToolContext] = []
    draft_result: dict[str, Any] = {}

    def _make_tool_ctx(*, settings: Any, budget_limit_usd: float | None = None) -> ToolContext:
        built = ToolContext(
            settings=settings,
            accounts_table=accounts_tbl,
            actions_table=actions_tbl,
            sagemaker_runtime=sm,
            budget_limit_usd=budget_limit_usd,
        )
        created_ctxs.append(built)
        return built

    class _FakeAgent:
        def __init__(self, *, model: Any, tools: list[Any], system_prompt: str, callback_handler: Any) -> None:
            self._tools = tools

        def __call__(self, prompt: str) -> str:
            consultar, simular, crear_borrador = self._tools
            consultar(account_id="ACC-1001")
            simular(account_id="ACC-1001", discount_offered_pct=0, priority_support_offered=1)
            draft_result.update(
                crear_borrador(
                    account_id="ACC-1001",
                    recommended_offer="Soporte prioritario",
                    discount_pct=0,
                    priority_support=True,
                    contract_extension_days=0,
                    expected_arr_saved_usd=6518.4,
                    net_value_usd=5918.4,
                )
            )
            return "El riesgo base de ACC-1001 es 95.75% y ninguna opcion entra en USD 150."

    monkeypatch.setattr(agent_module, "ToolContext", _make_tool_ctx)
    monkeypatch.setattr(agent_module, "BedrockModel", lambda **kwargs: object())
    monkeypatch.setattr(agent_module, "Agent", _FakeAgent)

    req = CopilotRequest(
        account_id="ACC-1001",
        question="Solo tengo USD 150 de presupuesto maximo.",
        budget_limit_usd=150.0,
    )
    resp = run_copilot(req, use_cache=False)

    assert len(created_ctxs) == 1
    assert created_ctxs[0].budget_limit_usd == 150.0
    assert draft_result["isError"] is True
    assert "BUDGET_VIOLATION" in draft_result["error"]
    assert len(actions_tbl.written) == 0
    assert resp.pending_action_id is None
    assert resp.verifier.verdict == "unsure"
