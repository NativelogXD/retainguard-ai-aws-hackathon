"""Generate a synthetic, PII-free B2B churn dataset with a stratified 3-way split.

Outputs (written under ml/data/):
- train.csv: 70% stratified split, headerless, target in column 0 (SageMaker XGBoost format).
- val.csv:   15% stratified split for early stopping and hyperparameter validation.
- test.csv:  15% untouched holdout split for unbiased final evaluation.
- schema.json: Single source of truth for feature order, monotonicity constraints, and split stats.
- accounts_seed.json: 12 fictional B2B accounts for DynamoDB seeding and UI demos (zero PII).
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import train_test_split

# Ordered feature contract shared by training, local validation, and SageMaker inference.
# Monotonicity signs enforce business logic in tree splits:
#   -1 = higher value cannot increase churn risk
#   +1 = higher value cannot decrease churn risk
#    0 = unconstrained
FEATURE_SPEC: list[tuple[str, int]] = [
    ("tenure_months", -1),
    ("arr_usd", 0),
    ("usage_drop_pct", 1),
    ("open_tickets", 1),
    ("sla_breaches", 1),
    ("payment_delay_days", 1),
    ("discount_offered_pct", -1),
    ("priority_support_offered", -1),
    ("contract_extension_days", -1),
]

FEATURE_COLUMNS = [name for name, _ in FEATURE_SPEC]
MONOTONE_CONSTRAINTS = tuple(sign for _, sign in FEATURE_SPEC)

SEED = 42
N_SAMPLES = 3000
BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"


def sigmoid(x: np.ndarray) -> np.ndarray:
    """Compute numerically stable logistic probability."""
    return 1.0 / (1.0 + np.exp(-x))


def generate_training_dataframe(n_samples: int = N_SAMPLES, seed: int = SEED) -> pd.DataFrame:
    """Synthesize B2B subscription telemetry plus explicit retention intervention levers."""
    rng = np.random.default_rng(seed)

    tenure_months = rng.integers(1, 61, size=n_samples)
    arr_usd = np.round(rng.uniform(2400, 60000, size=n_samples), 2)
    usage_drop_pct = np.round(rng.uniform(0, 90, size=n_samples), 1)
    open_tickets = rng.integers(0, 16, size=n_samples)
    sla_breaches = rng.integers(0, 7, size=n_samples)
    payment_delay_days = rng.integers(0, 46, size=n_samples)

    # Counterfactual levers included as model features so SageMaker responds to What-If simulations.
    discount_offered_pct = rng.choice([0, 10, 15, 20, 25], size=n_samples, p=[0.45, 0.20, 0.15, 0.12, 0.08])
    priority_support_offered = rng.choice([0, 1], size=n_samples, p=[0.65, 0.35])
    contract_extension_days = rng.choice([0, 15, 30], size=n_samples, p=[0.60, 0.20, 0.20])

    logits = (
        -2.3
        - 0.030 * tenure_months
        - 0.000012 * arr_usd
        + 0.048 * usage_drop_pct
        + 0.16 * open_tickets
        + 0.42 * sla_breaches
        + 0.045 * payment_delay_days
        - 0.065 * discount_offered_pct
        - 0.95 * priority_support_offered
        - 0.025 * contract_extension_days
        # Priority support has a stronger retention effect on accounts suffering ticket overload.
        - 0.08 * priority_support_offered * open_tickets
        + rng.normal(0.0, 0.35, size=n_samples)
    )

    churn_prob = sigmoid(logits)
    churn = (rng.uniform(0.0, 1.0, size=n_samples) < churn_prob).astype(int)

    return pd.DataFrame(
        {
            "churn": churn,
            "tenure_months": tenure_months,
            "arr_usd": arr_usd,
            "usage_drop_pct": usage_drop_pct,
            "open_tickets": open_tickets,
            "sla_breaches": sla_breaches,
            "payment_delay_days": payment_delay_days,
            "discount_offered_pct": discount_offered_pct,
            "priority_support_offered": priority_support_offered,
            "contract_extension_days": contract_extension_days,
        }
    )


def build_demo_accounts() -> list[dict]:
    """Return 12 fictional B2B accounts (zero PII) spanning high, medium, and low risk."""
    return [
        {
            "account_id": "ACC-1001",
            "company_alias": "NovaLogix Latam",
            "plan_tier": "Enterprise",
            "arr_usd": 48000,
            "tenure_months": 14,
            "usage_drop_pct": 68.0,
            "open_tickets": 11,
            "sla_breaches": 4,
            "payment_delay_days": 18,
            "max_discount_policy_pct": 15,
        },
        {
            "account_id": "ACC-1002",
            "company_alias": "AndesPay Ops",
            "plan_tier": "Growth",
            "arr_usd": 24000,
            "tenure_months": 8,
            "usage_drop_pct": 54.0,
            "open_tickets": 7,
            "sla_breaches": 3,
            "payment_delay_days": 25,
            "max_discount_policy_pct": 20,
        },
        {
            "account_id": "ACC-1003",
            "company_alias": "CloudVibe Retail",
            "plan_tier": "Enterprise",
            "arr_usd": 56000,
            "tenure_months": 28,
            "usage_drop_pct": 42.0,
            "open_tickets": 9,
            "sla_breaches": 2,
            "payment_delay_days": 5,
            "max_discount_policy_pct": 15,
        },
        {
            "account_id": "ACC-1004",
            "company_alias": "FleteRapido Cloud",
            "plan_tier": "Starter",
            "arr_usd": 7200,
            "tenure_months": 4,
            "usage_drop_pct": 75.0,
            "open_tickets": 5,
            "sla_breaches": 2,
            "payment_delay_days": 32,
            "max_discount_policy_pct": 20,
        },
        {
            "account_id": "ACC-1005",
            "company_alias": "Solarix Energia",
            "plan_tier": "Enterprise",
            "arr_usd": 42000,
            "tenure_months": 36,
            "usage_drop_pct": 12.0,
            "open_tickets": 1,
            "sla_breaches": 0,
            "payment_delay_days": 0,
            "max_discount_policy_pct": 10,
        },
        {
            "account_id": "ACC-1006",
            "company_alias": "MedLink Digital",
            "plan_tier": "Growth",
            "arr_usd": 19500,
            "tenure_months": 19,
            "usage_drop_pct": 38.0,
            "open_tickets": 6,
            "sla_breaches": 1,
            "payment_delay_days": 12,
            "max_discount_policy_pct": 15,
        },
        {
            "account_id": "ACC-1007",
            "company_alias": "MercatoB2B Tech",
            "plan_tier": "Growth",
            "arr_usd": 29000,
            "tenure_months": 11,
            "usage_drop_pct": 61.0,
            "open_tickets": 8,
            "sla_breaches": 3,
            "payment_delay_days": 9,
            "max_discount_policy_pct": 15,
        },
        {
            "account_id": "ACC-1008",
            "company_alias": "Vortex Telecom",
            "plan_tier": "Enterprise",
            "arr_usd": 60000,
            "tenure_months": 44,
            "usage_drop_pct": 28.0,
            "open_tickets": 4,
            "sla_breaches": 1,
            "payment_delay_days": 4,
            "max_discount_policy_pct": 10,
        },
        {
            "account_id": "ACC-1009",
            "company_alias": "Kora Finanzas",
            "plan_tier": "Starter",
            "arr_usd": 9600,
            "tenure_months": 6,
            "usage_drop_pct": 49.0,
            "open_tickets": 3,
            "sla_breaches": 1,
            "payment_delay_days": 21,
            "max_discount_policy_pct": 20,
        },
        {
            "account_id": "ACC-1010",
            "company_alias": "AgroDatos Sur",
            "plan_tier": "Growth",
            "arr_usd": 16800,
            "tenure_months": 22,
            "usage_drop_pct": 8.0,
            "open_tickets": 0,
            "sla_breaches": 0,
            "payment_delay_days": 0,
            "max_discount_policy_pct": 15,
        },
        {
            "account_id": "ACC-1011",
            "company_alias": "Nexus EduCloud",
            "plan_tier": "Growth",
            "arr_usd": 21000,
            "tenure_months": 9,
            "usage_drop_pct": 57.0,
            "open_tickets": 10,
            "sla_breaches": 2,
            "payment_delay_days": 14,
            "max_discount_policy_pct": 15,
        },
        {
            "account_id": "ACC-1012",
            "company_alias": "Alianza Distri",
            "plan_tier": "Enterprise",
            "arr_usd": 38500,
            "tenure_months": 31,
            "usage_drop_pct": 19.0,
            "open_tickets": 2,
            "sla_breaches": 0,
            "payment_delay_days": 2,
            "max_discount_policy_pct": 10,
        },
    ]


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    df = generate_training_dataframe()

    # Stratified 70 / 15 / 15 split: test.csv stays untouched during training and early stopping.
    train_df, temp_df = train_test_split(
        df, test_size=0.30, stratify=df["churn"], random_state=SEED
    )
    val_df, test_df = train_test_split(
        temp_df, test_size=0.50, stratify=temp_df["churn"], random_state=SEED
    )

    for filename, split_df in [
        ("train.csv", train_df),
        ("val.csv", val_df),
        ("test.csv", test_df),
    ]:
        # SageMaker built-in XGBoost expects no header and target in column 0.
        split_df.to_csv(DATA_DIR / filename, index=False, header=False)

    schema = {
        "target_column": "churn",
        "feature_columns": FEATURE_COLUMNS,
        "monotone_constraints": list(MONOTONE_CONSTRAINTS),
        "seed": SEED,
        "splits": {
            "train": {"rows": len(train_df), "churn_rate": round(float(train_df["churn"].mean()), 4)},
            "val": {"rows": len(val_df), "churn_rate": round(float(val_df["churn"].mean()), 4)},
            "test": {"rows": len(test_df), "churn_rate": round(float(test_df["churn"].mean()), 4)},
        },
    }
    (DATA_DIR / "schema.json").write_text(json.dumps(schema, indent=2), encoding="utf-8")

    accounts = build_demo_accounts()
    (DATA_DIR / "accounts_seed.json").write_text(json.dumps(accounts, indent=2), encoding="utf-8")

    print("Stratified 3-way dataset generated:")
    print(json.dumps(schema, indent=2))
    print(f"Demo accounts written: {len(accounts)} -> {DATA_DIR / 'accounts_seed.json'}")


if __name__ == "__main__":
    main()
