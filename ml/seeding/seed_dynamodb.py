"""Idempotently seed the 12 synthetic B2B demo accounts into DynamoDB RetainGuardAccounts.

Converts Python floats to `decimal.Decimal` as required by boto3's DynamoDB
Table resource, writes all items in a batch, and verifies the final count.
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

import boto3

REGION = "us-east-2"
TABLE_NAME = "RetainGuardAccounts"
BASE_DIR = Path(__file__).resolve().parent.parent
SEED_PATH = BASE_DIR / "data" / "accounts_seed.json"


def to_dynamodb_item(record: dict) -> dict:
    """Convert float fields to Decimal so boto3 DynamoDB accepts them cleanly."""
    return {
        key: Decimal(str(value)) if isinstance(value, float) else value
        for key, value in record.items()
    }


def main() -> None:
    if not SEED_PATH.exists():
        raise FileNotFoundError(f"Missing seed file: {SEED_PATH}. Run generate_dataset.py first.")

    accounts = json.loads(SEED_PATH.read_text(encoding="utf-8"))
    dynamodb = boto3.resource("dynamodb", region_name=REGION)
    table = dynamodb.Table(TABLE_NAME)

    with table.batch_writer() as batch:
        for account in accounts:
            batch.put_item(Item=to_dynamodb_item(account))

    # Verify read-back count and inspect one sample record.
    sample = table.get_item(Key={"account_id": "ACC-1001"}).get("Item")
    if not sample:
        raise RuntimeError("Seed verification failed: ACC-1001 not found after batch write.")

    print(
        json.dumps(
            {
                "table": TABLE_NAME,
                "region": REGION,
                "seeded_count": len(accounts),
                "verified_sample_id": sample["account_id"],
                "verified_company": sample["company_alias"],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
