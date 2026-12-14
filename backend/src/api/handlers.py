"""AWS Lambda HTTP API v2 handler & shared business endpoints for RetainGuard AI.

Routes:
- GET  /health
- GET  /accounts
- GET  /accounts/{account_id}/actions
- POST /copilot
- POST /approve   (Human-in-the-Loop approval boundary)
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key
from pydantic import ValidationError

from src.agents.agent import run_copilot
from src.agents.tools import _from_dynamodb
from src.core.config import SETTINGS, Settings
from src.core.schemas import ApprovalRequest, CopilotRequest

CORS_HEADERS = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
}


def _json_response(status_code: int, payload: Any) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": CORS_HEADERS,
        "body": json.dumps(payload, ensure_ascii=False),
    }


def list_accounts(settings: Settings = SETTINGS) -> list[dict[str, Any]]:
    """Return all 12 synthetic B2B accounts sorted by account_id."""
    table = boto3.resource("dynamodb", region_name=settings.aws_region).Table(settings.accounts_table)
    items = table.scan().get("Items", [])
    cleaned = [_from_dynamodb(item) for item in items]
    cleaned.sort(key=lambda row: row["account_id"])
    return cleaned


def list_account_actions(account_id: str, settings: Settings = SETTINGS) -> list[dict[str, Any]]:
    """Query HITL actions for a single B2B account using the `byAccountIndex` GSI (O(1) Query)."""
    table = boto3.resource("dynamodb", region_name=settings.aws_region).Table(settings.actions_table)
    resp = table.query(
        IndexName="byAccountIndex",
        KeyConditionExpression=Key("account_id").eq(account_id),
        ScanIndexForward=False,
    )
    return [_from_dynamodb(item) for item in resp.get("Items", [])]


def apply_hitl_decision(request: ApprovalRequest, settings: Settings = SETTINGS) -> dict[str, Any]:
    """Transition a PENDING_APPROVAL action to APPROVED or REJECTED upon explicit human click."""
    table = boto3.resource("dynamodb", region_name=settings.aws_region).Table(settings.actions_table)
    decided_at = datetime.now(timezone.utc).isoformat()
    resp = table.update_item(
        Key={"action_id": request.action_id, "created_at": request.created_at},
        UpdateExpression="SET #s = :status, decided_at = :decided_at, reviewer_note = :note",
        ExpressionAttributeNames={"#s": "status"},
        ExpressionAttributeValues={
            ":status": request.decision,
            ":decided_at": decided_at,
            ":note": request.reviewer_note,
        },
        ReturnValues="ALL_NEW",
    )
    return _from_dynamodb(resp["Attributes"])

#Llega el HTTP a API Gateway y entra a Lambda
#Lambda lee el body del request (un JSON) y lo valida con Pydantic
#Decide que camino tomar segun el path

def lambda_handler(event: dict[str, Any], context: Any = None) -> dict[str, Any]:
    """Single AWS Lambda entrypoint handling API Gateway HTTP API v2 events."""
    http_ctx = event.get("requestContext", {}).get("http", {})
    method = http_ctx.get("method", "GET").upper()#lee metodo que posee
    path = event.get("rawPath", "/health")#lee ruta que posee 

    if method == "OPTIONS":
        return _json_response(200, {"ok": True})

    try:
        if method == "GET" and path == "/health":
            return _json_response(
                200,
                {
                    "ok": True,
                    "service": "retainguard-ai",
                    "region": SETTINGS.aws_region,
                    "bundle_version": SETTINGS.bundle_version,
                    "time": datetime.now(timezone.utc).isoformat(),
                },
            )

        if method == "GET" and path == "/accounts":
            return _json_response(200, {"accounts": list_accounts()})

        if method == "GET" and path.startswith("/accounts/") and path.endswith("/actions"):
            account_id = path.split("/")[2]
            return _json_response(200, {"account_id": account_id, "actions": list_account_actions(account_id)})

        if method == "POST" and path == "/copilot":
            body = json.loads(event.get("body") or "{}")# convierte event["body"] de string JSON a dict
            req = CopilotRequest.model_validate(body)#valida con pydantic exigiendo formato
            result = run_copilot(req)#llama a la funcion run_copilot(se comunican desde aca)
            return _json_response(200, result.model_dump())#devuelve el resultado en formato JSON

        if method == "POST" and path == "/approve":
            body = json.loads(event.get("body") or "{}")#convierte event["body"] de string JSON a dict
            req = ApprovalRequest.model_validate(body)#valida con pydantic exigiendo formato
            updated = apply_hitl_decision(req)
            return _json_response(200, {"ok": True, "action": updated})

        return _json_response(404, {"error": f"Route not found: {method} {path}"})
    except ValidationError as exc:
        return _json_response(400, {"error": "Validation error", "details": exc.errors()})
    except Exception as exc:
        return _json_response(500, {"error": str(exc)})
