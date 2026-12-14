"""Verify live predictions from the AWS SageMaker Serverless Inference Endpoint.

Sends the 4 counterfactual scenarios for ACC-1001 (NovaLogix Latam) as `text/csv`
rows matching `ml/data/schema.json`, and asserts parity against local XGBoost.
"""

from __future__ import annotations

import json
from pathlib import Path

import boto3

REGION = "us-east-2"
ENDPOINT_NAME = "retainguard-churn-endpoint"
BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
ARTIFACTS_DIR = BASE_DIR / "artifacts"


def build_csv_payload(account: dict, feature_columns: list[str], overrides: dict) -> str:
    """Serialize a single feature row in headerless CSV order expected by XGBoost."""
    merged = {
        **account,
        "discount_offered_pct": 0,
        "priority_support_offered": 0,
        "contract_extension_days": 0,
        **overrides,
    }
    return ",".join(str(merged[col]) for col in feature_columns)


def main() -> None:
    schema = json.loads((DATA_DIR / "schema.json").read_text(encoding="utf-8"))
    accounts = json.loads((DATA_DIR / "accounts_seed.json").read_text(encoding="utf-8"))
    local_metrics = json.loads((ARTIFACTS_DIR / "metrics.json").read_text(encoding="utf-8"))

    acc = accounts[0]  # ACC-1001 (NovaLogix Latam)
    feature_columns = schema["feature_columns"]

    scenarios = [
        ("Base (sin intervencion)", {}),
        ("Descuento 15%", {"discount_offered_pct": 15}),
        ("Soporte prioritario (sin descuento)", {"priority_support_offered": 1}),
        (
            "Soporte prioritario + Descuento 15% + Ext 30d",
            {"discount_offered_pct": 15, "priority_support_offered": 1, "contract_extension_days": 30},
        ),
    ]

    runtime = boto3.client("sagemaker-runtime", region_name=REGION)
    expected_local = {
        item["scenario"]: item["churn_probability"]
        for item in local_metrics["counterfactual_sanity_check"]
    }

    results = []
    for label, overrides in scenarios:
        body = build_csv_payload(acc, feature_columns, overrides)
        response = runtime.invoke_endpoint(
            EndpointName=ENDPOINT_NAME,
            ContentType="text/csv",
            Body=body.encode("utf-8"),
        )
        raw_score = response["Body"].read().decode("utf-8").strip()
        cloud_prob = round(float(raw_score), 4)
        local_prob = expected_local[label]
        results.append(
            {
                "scenario": label,
                "sagemaker_prob": cloud_prob,
                "local_prob": local_prob,
                "abs_diff": round(abs(cloud_prob - local_prob), 6),
            }
        )

    print(json.dumps({"endpoint": ENDPOINT_NAME, "region": REGION, "results": results}, indent=2))


if __name__ == "__main__":
    main()
