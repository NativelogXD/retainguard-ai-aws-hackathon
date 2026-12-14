"""Compatibility shim preserving AWS Lambda entrypoint `src.handlers.lambda_handler`."""

from src.api.handlers import (
    apply_hitl_decision,
    lambda_handler,
    list_account_actions,
    list_accounts,
)

__all__ = [
    "apply_hitl_decision",
    "lambda_handler",
    "list_account_actions",
    "list_accounts",
]
