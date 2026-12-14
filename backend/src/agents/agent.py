"""Strands Agent orchestration, DynamoDB TTL caching, and 4-layer observability.

Connects Amazon Bedrock (`us.amazon.nova-lite-v1:0`, explicit `max_tokens=600`
and `region_name="us-east-2"`), the 3 deterministic tools in `tools.py`, the
independent verifier in `verifier.py`, and FinOps TTL caching in `RetainGuardCache`.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import time
import uuid
from typing import Any

import boto3
from strands import Agent
from strands.models import BedrockModel

from src.agents.tools import ToolContext, build_strands_tools, classify_risk_level
from src.agents.verifier import verify_recommendation
from src.core.config import SETTINGS, SYSTEM_PROMPT, Settings, estimate_bedrock_cost_usd
from src.core.schemas import (
    B2BAccount,
    CopilotRequest,
    CopilotResponse,
    ObservabilityTelemetry,
)

def _configure_logger(name: str = "retainguard") -> logging.Logger:
    """Configure logger so 4-layer JSON telemetry logs emit at INFO in Lambda and locally."""
    configured = logging.getLogger(name)
    configured.setLevel(logging.INFO)
    configured.propagate = True
    if not configured.handlers and not logging.getLogger().handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(message)s"))
        configured.addHandler(handler)
    return configured


logger = _configure_logger()

#construye una llave unica para la consulta  a la cache 
# junta cuenta + pregunta + presupuesto + bundle_version y saca un hash SHA-256
# de esta manera si cambia alguno de estos datos, se genera una nueva llave

def build_cache_key(request: CopilotRequest, settings: Settings = SETTINGS) -> str:
    """Genera una clave deterministica SHA-256 para buscar la consulta en RetainGuardCache.

    Une cuenta + pregunta normalizada + presupuesto + bundle_version: si cambia el modelo,
    el prompt o el artefacto XGBoost, cambia el hash y se invalida el cache antiguo solo.
    """
    normalized = " ".join(request.question.lower().split()) # Normaliza espacios y pasa request.question a minúsculas
    budget_part = f"{request.budget_limit_usd:.2f}" if request.budget_limit_usd is not None else "none" # Formatea el presupuesto
    raw = f"{request.account_id}|{normalized}|{budget_part}|{settings.bundle_version}" # Une todos los campos
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()# retorna 


_THINKING_BLOCK_RE = re.compile(r"<thinking>.*?</thinking>", re.DOTALL | re.IGNORECASE)
_RESPONSE_TAG_RE = re.compile(r"</?response>", re.IGNORECASE)


def clean_model_output(raw_text: str) -> str:
    """Strip Nova Lite XML wrapper tags (<thinking>, <response>) so end users see clean prose."""
    without_thinking = _THINKING_BLOCK_RE.sub("", raw_text)
    unwrapped = _RESPONSE_TAG_RE.sub("", without_thinking)
    return unwrapped.strip()


def _extract_token_usage(agent_result: Any) -> tuple[int, int]:
    """Safely read input/output tokens from a Strands AgentResult across SDK versions."""
    metrics = getattr(agent_result, "metrics", None)
    accumulated = getattr(metrics, "accumulated_usage", None) if metrics else None
    if isinstance(accumulated, dict):
        return (
            int(accumulated.get("inputTokens", 0) or 0),
            int(accumulated.get("outputTokens", 0) or 0),
        )
    return 0, 0


def _emit_four_layer_log(telemetry: ObservabilityTelemetry, account_id: str) -> None:
    """Emit structured JSON log covering System, Behavior, Quality, and FinOps layers."""
    payload = {
        "event": "copilot_invocation",
        "request_id": telemetry.request_id,
        "account_id": account_id,
        "layer_system": {
            "latency_ms": telemetry.latency_ms,
            "cache_status": telemetry.cache_status,
        },
        "layer_behavior": {
            "tool_calls_count": telemetry.tool_calls_count,
            "tool_error_count": telemetry.tool_error_count,
        },
        "layer_quality": {
            "verifier_verdict": telemetry.verifier_verdict,
            "bundle_version": telemetry.bundle_version,
        },
        "layer_finops": {
            "input_tokens": telemetry.input_tokens,
            "output_tokens": telemetry.output_tokens,
            "estimated_cost_usd": telemetry.estimated_cost_usd,
        },
    }
    logger.info(json.dumps(payload, ensure_ascii=False))


def _get_cache_table(settings: Settings) -> Any:
    """Abre conexion a DynamoDB (RetainGuardCache) en us-east-2 firmada con el IAM Role de Lambda."""
    return boto3.resource("dynamodb", region_name=settings.aws_region).Table(settings.cache_table)


def _read_cache(cache_table: Any, cache_key: str) -> dict[str, Any] | None:
    """Consulta RetainGuardCache por SHA-256 (get_item).

    Retorna el JSON guardado (HIT) solo si existe y su TTL (expires_at) sigue vigente;
    de lo contrario retorna None (MISS) para continuar hacia Bedrock + SageMaker.
    """
    resp = cache_table.get_item(Key={"cache_key": cache_key}) #Comunica con AWS: envía get_item(Key={"cache_key": cache_key}) vía HTTPS a DynamoDB RetainGuardCache. Obtiene: resp
    item = resp.get("Item")#extare item si existe 
    if not item:
        return None
    if int(item.get("expires_at", 0)) <= int(time.time()): #Verifica que expires_at > int(time.time()); si expiró, retorna None
        return None
    return json.loads(item["response_json"]) #parsea el JSON


def _write_cache(
    cache_table: Any,
    cache_key: str,
    response: CopilotResponse,
    settings: Settings,
) -> None:
    expires_at = int(time.time()) + settings.cache_ttl_seconds
    cache_table.put_item(
        Item={
            "cache_key": cache_key,
            "response_json": response.model_dump_json(),
            "bundle_version": settings.bundle_version,
            "expires_at": expires_at,
        }
    )


def run_copilot(
    request: CopilotRequest,
    *,
    settings: Settings = SETTINGS,
    use_cache: bool = True,
    ctx: ToolContext | None = None,
    cache_table: Any = None,
) -> CopilotResponse:
    """Execute the full RetainGuard AI pipeline: Cache -> Strands Agent -> Verifier -> Log."""
    started = time.perf_counter()# inicia cronometro started - guarda timestamp inicial para medir latencia
    request_id = f"req-{uuid.uuid4().hex[:10]}"# genera request_id = "req-...".

    
    

    cache_key = build_cache_key(request, settings)#calcula el hash SHA-256 llamando a build_cache_key()
    resolved_cache_table = cache_table if cache_table is not None else (_get_cache_table(settings) if use_cache else None)    #abre conexión boto3 a DynamoDB RetainGuardCache vía _get_cache_table()
    
    if use_cache and resolved_cache_table is not None:
        cached = _read_cache(resolved_cache_table, cache_key)
        if cached is not None:
            latency_ms = int((time.perf_counter() - started) * 1000)
            cached["telemetry"] = ObservabilityTelemetry(  #ejecuta _read_cache()
                request_id=request_id,
                latency_ms=latency_ms,
                cache_status="HIT",
                input_tokens=0,
                output_tokens=0,
                estimated_cost_usd=0.0,
                tool_calls_count=0,
                tool_error_count=0,
                verifier_verdict=cached["verifier"]["verdict"],
                bundle_version=settings.bundle_version,
            ).model_dump()
            response = CopilotResponse.model_validate(cached)
            _emit_four_layer_log(response.telemetry, request.account_id)
            return response

    # 2. Strands Agent with pinned Bedrock Nova Lite model & region (Clase 7 rule).
    tool_ctx = (
        ctx
        if ctx is not None
        else ToolContext(settings=settings, budget_limit_usd=request.budget_limit_usd)
    )
    if tool_ctx.budget_limit_usd is None and request.budget_limit_usd is not None:
        tool_ctx.budget_limit_usd = request.budget_limit_usd
    model = BedrockModel(
        model_id=settings.bedrock_model_id,
        region_name=settings.aws_region,
        max_tokens=settings.max_tokens,
        temperature=settings.temperature,
    )
    agent = Agent(
        model=model,
        tools=build_strands_tools(tool_ctx),
        system_prompt=SYSTEM_PROMPT,
        callback_handler=None,
    )

    budget_clause = (
        f" Presupuesto maximo del incentivo: USD {request.budget_limit_usd:.2f}."
        if request.budget_limit_usd is not None
        else ""
    )
    user_prompt = f"Cuenta objetivo: {request.account_id}.{budget_clause} Consulta del ejecutivo: {request.question}"
# MOTOR LOOP 
#- MANDA A BEDROCK/ RECIBE TOOLUSE/EJECUTA HERRAMIENTA/ENVIA RETURN DEVUELTA A BEDROCK
    agent_result = agent(user_prompt)
    recommendation_text = clean_model_output(str(agent_result))
    input_tokens, output_tokens = _extract_token_usage(agent_result)
    estimated_cost = estimate_bedrock_cost_usd(input_tokens, output_tokens)

    # 3. Independent deterministic verification (Tokyo Lectures 4, 6 & 8).
    verifier = verify_recommendation(
        account_id=request.account_id,
        recommendation_text=recommendation_text,
        ctx=tool_ctx,
        budget_limit_usd=request.budget_limit_usd,
    )

    # Fallback placeholder account if account_not_found so CopilotResponse stays strongly typed.
    account = tool_ctx.observed_accounts.get(request.account_id)
    if account is None:
        account = B2BAccount(
            account_id=request.account_id,
            company_alias="Cuenta no registrada",
            plan_tier="Starter",
            arr_usd=1.0,
            tenure_months=1,
            usage_drop_pct=0.0,
            open_tickets=0,
            sla_breaches=0,
            payment_delay_days=0,
            max_discount_policy_pct=0,
        )

    base_prob = tool_ctx.base_probabilities.get(request.account_id, 0.0)
    latency_ms = int((time.perf_counter() - started) * 1000)

    telemetry = ObservabilityTelemetry(
        request_id=request_id,
        latency_ms=latency_ms,
        cache_status="MISS",
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        estimated_cost_usd=estimated_cost,
        tool_calls_count=tool_ctx.tool_calls_count,
        tool_error_count=tool_ctx.tool_error_count,
        verifier_verdict=verifier.verdict,
        bundle_version=settings.bundle_version,
    )

    response = CopilotResponse(
        account=account,
        risk_level=classify_risk_level(base_prob),
        base_churn_probability=base_prob,
        scenarios=tool_ctx.observed_scenarios,
        recommendation_markdown=recommendation_text,
        pending_action_id=tool_ctx.draft_action["action_id"] if tool_ctx.draft_action else None,
        pending_action_created_at=tool_ctx.draft_action["created_at"] if tool_ctx.draft_action else None,
        verifier=verifier,
        telemetry=telemetry,
    )

    # Cache only verified `pass` responses for real existing accounts.
    if (
        use_cache
        and resolved_cache_table is not None
        and verifier.verdict == "pass"
        and not tool_ctx.account_not_found
    ):
        _write_cache(resolved_cache_table, cache_key, response, settings)

    _emit_four_layer_log(telemetry, request.account_id)
    return response
