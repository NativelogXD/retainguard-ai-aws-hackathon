"""Local FastAPI server wrapping the exact same backend logic as AWS Lambda (Clase 7 pattern).

Run locally with:
  uv run uvicorn src.api.local_app:app --reload --port 8000
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from src.agents.agent import run_copilot
from src.api.handlers import apply_hitl_decision, list_account_actions, list_accounts
from src.core.config import SETTINGS
from src.core.schemas import ApprovalRequest, CopilotRequest

app = FastAPI(title="RetainGuard AI Local API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "service": "retainguard-ai",
        "region": SETTINGS.aws_region,
        "bundle_version": SETTINGS.bundle_version,
        "time": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/accounts")
def get_accounts() -> dict[str, Any]:
    return {"accounts": list_accounts()}


@app.get("/accounts/{account_id}/actions")
def get_account_actions(account_id: str) -> dict[str, Any]:
    return {"account_id": account_id, "actions": list_account_actions(account_id)}


@app.post("/copilot")
def post_copilot(req: CopilotRequest) -> dict[str, Any]:
    return run_copilot(req).model_dump()


@app.post("/approve")
def post_approve(req: ApprovalRequest) -> dict[str, Any]:
    return {"ok": True, "action": apply_hitl_decision(req)}
