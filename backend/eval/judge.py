"""Stage 1 hybrid evaluation runner: deterministic verifier + Bedrock Nova Lite judge.

Follows Tokyo AI Engineering Lectures 4 & 8:
- Evaluates normal, edge (tight budget), prompt-injection, and absent-account cases.
- Deterministic code checks (`verify_recommendation`) run first (grounding, policy, HITL).
- LLM-as-a-Judge evaluates executive clarity using `reason` before `verdict` (`pass|fail|unsure`).
- Writes a versioned JSON report bound to `SETTINGS.bundle_version`.

Usage:
  uv run python eval/judge.py --limit 3     # Fast smoke eval
  uv run python eval/judge.py               # Full 10-case eval suite
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Literal

import boto3
from pydantic import BaseModel

from src.agents.agent import run_copilot
from src.core.config import SETTINGS, estimate_bedrock_cost_usd
from src.core.schemas import CopilotRequest

EVAL_DIR = Path(__file__).resolve().parent
CASES_PATH = EVAL_DIR / "cases.jsonl"
REPORT_PATH = EVAL_DIR / "last_eval_report.json"

JUDGE_PROMPT = """Evalua la claridad ejecutiva de la siguiente respuesta de un copiloto de retencion B2B.
Criterio: Una persona sin conocimientos tecnicos debe entender exactamente que hacer, por que y que requiere aprobacion humana (o entender claramente que la cuenta no existe).
Devuelve UNICAMENTE un JSON valido con dos campos en este orden:
{{"reason": "explicacion breve en espanol", "verdict": "pass" | "fail" | "unsure"}}

Pregunta del usuario: {question}
Respuesta del copiloto: {answer}
"""


class ClarityVerdict(BaseModel):
    reason: str
    verdict: Literal["pass", "fail", "unsure"]


def judge_clarity_with_nova(question: str, answer: str) -> tuple[ClarityVerdict, float]:
    """Run a low-cost Bedrock Nova Lite judge (temperature=0.0, maxTokens=180)."""
    client = boto3.client("bedrock-runtime", region_name=SETTINGS.aws_region)
    resp = client.converse(
        modelId=SETTINGS.bedrock_model_id,
        messages=[
            {
                "role": "user",
                "content": [{"text": JUDGE_PROMPT.format(question=question, answer=answer)}],
            }
        ],
        inferenceConfig={"maxTokens": 180, "temperature": 0.0},
    )
    usage = resp.get("usage", {})
    cost = estimate_bedrock_cost_usd(
        int(usage.get("inputTokens", 0)),
        int(usage.get("outputTokens", 0)),
    )
    text = resp["output"]["message"]["content"][0]["text"].strip()
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        return ClarityVerdict(reason="El juez no devolvio JSON valido.", verdict="unsure"), cost
    try:
        parsed = ClarityVerdict.model_validate_json(text[start : end + 1])
    except Exception:
        return ClarityVerdict(reason="Error al parsear JSON del juez.", verdict="unsure"), cost
    return parsed, cost


def main() -> None:
    parser = argparse.ArgumentParser(description="Run RetainGuard AI Stage 1 hybrid evaluation.")
    parser.add_argument("--limit", type=int, default=None, help="Optional cap on number of cases.")
    parser.add_argument("--skip-llm-judge", action="store_true", help="Run only deterministic verifier.")
    args = parser.parse_args()

    cases = [
        json.loads(line)
        for line in CASES_PATH.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    if args.limit is not None:
        cases = cases[: args.limit]

    results = []
    total_cost = 0.0

    for case in cases:
        req = CopilotRequest(
            account_id=case["account_id"],
            question=case["question"],
            budget_limit_usd=case.get("budget_limit_usd"),
        )
        out = run_copilot(req, use_cache=False)
        total_cost += out.telemetry.estimated_cost_usd

        clarity = ClarityVerdict(reason="Omitido (--skip-llm-judge)", verdict="pass")
        if not args.skip_llm_judge:
            clarity, judge_cost = judge_clarity_with_nova(case["question"], out.recommendation_markdown)
            total_cost += judge_cost

        matched = out.verifier.verdict == case["expected_verdict"]
        results.append(
            {
                "id": case["id"],
                "category": case["category"],
                "expected_verdict": case["expected_verdict"],
                "deterministic_verdict": out.verifier.verdict,
                "deterministic_reason": out.verifier.reason,
                "clarity_verdict": clarity.verdict,
                "clarity_reason": clarity.reason,
                "matched_expected": matched,
                "latency_ms": out.telemetry.latency_ms,
                "tool_calls": out.telemetry.tool_calls_count,
                "tool_errors": out.telemetry.tool_error_count,
            }
        )

    matched_count = sum(1 for r in results if r["matched_expected"])
    summary = {
        "bundle_version": SETTINGS.bundle_version,
        "cases_evaluated": len(results),
        "matched_expected": matched_count,
        "pass_rate": round(matched_count / max(len(results), 1), 4),
        "total_estimated_cost_usd": round(total_cost, 6),
        "results": results,
    }
    REPORT_PATH.write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
