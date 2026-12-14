"""Train, validate, and package the RetainGuard AI XGBoost churn model for SageMaker.

Engineering standards enforced by this script:
1. Strict 3-way split hygiene: `train.csv` fits trees, `val.csv` drives early stopping,
   and `test.csv` remains completely untouched until final unbiased evaluation.
2. 5-fold Stratified Cross-Validation (`xgb.cv`) reporting mean +/- SD ROC-AUC and log-loss
   so model quality is never judged from a single lucky split.
3. Monotonicity constraints (`monotone_constraints`) matching `data/schema.json`,
   guaranteeing that retention levers (discount, priority support, extension) can never
   paradoxically increase predicted churn in counterfactual "What-If" simulations.
4. Optimal tree slicing (`booster[:best_iteration + 1]`) before saving so SageMaker serves
   the exact early-stopped ensemble rather than trailing overfit rounds.
5. Automated post-packaging verification: extracts `xgboost-model` from `model.tar.gz`
   in an isolated temp directory, reloads a fresh `xgb.Booster`, asserts prediction parity,
   verifies counterfactual monotonicity, and records SHA-256 fingerprints for bundle tracking.

Outputs (under ml/artifacts/):
- xgboost-model: Raw XGBoost 1.7.x booster binary (no extension, SageMaker convention).
- model.tar.gz:  Tarball with `xgboost-model` at archive root, ready for S3 + SageMaker.
- metrics.json:  CV stats, holdout test metrics, overfit gap, feature importance, and hashes.
"""

from __future__ import annotations

import hashlib
import json
import tarfile
import tempfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
import xgboost as xgb
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    f1_score,
    log_loss,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedKFold

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
ARTIFACTS_DIR = BASE_DIR / "artifacts"

SEED = 42
MAX_BOOST_ROUNDS = 400
EARLY_STOPPING_ROUNDS = 20
CV_FOLDS = 5


@dataclass(frozen=True)
class DatasetSplits:
    """Validated feature/target arrays for train, validation, and untouched holdout test."""

    X_train: np.ndarray
    y_train: np.ndarray
    X_val: np.ndarray
    y_val: np.ndarray
    X_test: np.ndarray
    y_test: np.ndarray


def sha256_file(path: Path) -> str:
    """Compute SHA-256 hex digest for artifact and schema reproducibility tracking."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_schema() -> dict:
    """Load the single-source-of-truth feature and monotonicity schema."""
    schema_path = DATA_DIR / "schema.json"
    if not schema_path.exists():
        raise FileNotFoundError(f"Missing schema at {schema_path}. Run generate_dataset.py first.")
    return json.loads(schema_path.read_text(encoding="utf-8"))


def load_split(csv_path: Path, expected_features: int) -> tuple[np.ndarray, np.ndarray]:
    """Load a headerless SageMaker CSV and fail fast if column count drifts from schema."""
    df = pd.read_csv(csv_path, header=None)
    expected_cols = expected_features + 1
    if df.shape[1] != expected_cols:
        raise ValueError(
            f"Schema mismatch in {csv_path.name}: expected {expected_cols} columns "
            f"(1 target + {expected_features} features), got {df.shape[1]}."
        )
    y = df.iloc[:, 0].to_numpy(dtype=np.float32)
    X = df.iloc[:, 1:].to_numpy(dtype=np.float32)
    return X, y


def load_all_splits(schema: dict) -> DatasetSplits:
    """Load and validate train, validation, and holdout test splits."""
    n_features = len(schema["feature_columns"])
    X_train, y_train = load_split(DATA_DIR / "train.csv", n_features)
    X_val, y_val = load_split(DATA_DIR / "val.csv", n_features)
    X_test, y_test = load_split(DATA_DIR / "test.csv", n_features)
    return DatasetSplits(X_train, y_train, X_val, y_val, X_test, y_test)


def build_xgb_params(schema: dict) -> dict:
    """Build regularized, monotonic XGBoost hyperparameters aligned with schema."""
    constraints = "(" + ",".join(str(int(c)) for c in schema["monotone_constraints"]) + ")"
    return {
        "objective": "binary:logistic",
        "eval_metric": ["logloss", "auc"],
        "max_depth": 4,
        "min_child_weight": 5,
        "eta": 0.05,
        "subsample": 0.85,
        "colsample_bytree": 0.90,
        "reg_lambda": 1.5,
        "reg_alpha": 0.1,
        "monotone_constraints": constraints,
        "seed": SEED,
    }


def run_cross_validation(X_train: np.ndarray, y_train: np.ndarray, params: dict) -> dict:
    """Estimate generalization stability via 5-fold stratified CV on the training split.

    Uses StratifiedKFold directly instead of xgb.cv() for NumPy 2.x compatibility with
    XGBoost 1.7.x (required by the SageMaker 1.7-1 inference container).
    """
    skf = StratifiedKFold(n_splits=CV_FOLDS, shuffle=True, random_state=SEED)
    fold_aucs: list[float] = []
    fold_losses: list[float] = []
    fold_best_rounds: list[int] = []

    for train_idx, val_idx in skf.split(X_train, y_train):
        d_tr = xgb.DMatrix(X_train[train_idx], label=y_train[train_idx])
        d_va = xgb.DMatrix(X_train[val_idx], label=y_train[val_idx])
        booster = xgb.train(
            params=params,
            dtrain=d_tr,
            num_boost_round=MAX_BOOST_ROUNDS,
            evals=[(d_va, "val")],
            early_stopping_rounds=EARLY_STOPPING_ROUNDS,
            verbose_eval=False,
        )
        best_trees = int(booster.best_iteration) + 1
        probs = booster[:best_trees].predict(d_va)
        fold_aucs.append(float(roc_auc_score(y_train[val_idx], probs)))
        fold_losses.append(float(log_loss(y_train[val_idx], probs)))
        fold_best_rounds.append(best_trees)

    return {
        "folds": CV_FOLDS,
        "best_round_mean": round(float(np.mean(fold_best_rounds)), 1),
        "roc_auc_mean": round(float(np.mean(fold_aucs)), 4),
        "roc_auc_std": round(float(np.std(fold_aucs, ddof=1)), 4),
        "logloss_mean": round(float(np.mean(fold_losses)), 4),
        "logloss_std": round(float(np.std(fold_losses, ddof=1)), 4),
    }


def train_with_early_stopping(splits: DatasetSplits, params: dict) -> tuple[xgb.Booster, int]:
    """Fit on train, monitor val for early stopping, and slice to exact best_iteration."""
    dtrain = xgb.DMatrix(splits.X_train, label=splits.y_train)
    dval = xgb.DMatrix(splits.X_val, label=splits.y_val)

    raw_booster = xgb.train(
        params=params,
        dtrain=dtrain,
        num_boost_round=MAX_BOOST_ROUNDS,
        evals=[(dtrain, "train"), (dval, "val")],
        early_stopping_rounds=EARLY_STOPPING_ROUNDS,
        verbose_eval=False,
    )
    best_trees = int(raw_booster.best_iteration) + 1
    # Slice off post-best rounds so SageMaker executes only the optimal ensemble.
    optimal_booster = raw_booster[:best_trees]
    return optimal_booster, best_trees


def compute_classification_metrics(
    booster: xgb.Booster, X: np.ndarray, y: np.ndarray
) -> dict[str, float | int]:
    """Compute discrimination, calibration, and threshold metrics for a dataset split."""
    probs = booster.predict(xgb.DMatrix(X))
    preds = (probs >= 0.5).astype(int)
    return {
        "samples": int(len(y)),
        "roc_auc": round(float(roc_auc_score(y, probs)), 4),
        "pr_auc": round(float(average_precision_score(y, probs)), 4),
        "log_loss": round(float(log_loss(y, probs)), 4),
        "brier_score": round(float(brier_score_loss(y, probs)), 4),
        "accuracy": round(float(accuracy_score(y, preds)), 4),
        "precision": round(float(precision_score(y, preds, zero_division=0)), 4),
        "recall": round(float(recall_score(y, preds, zero_division=0)), 4),
        "f1": round(float(f1_score(y, preds, zero_division=0)), 4),
    }


def extract_feature_importance(booster: xgb.Booster, feature_columns: list[str]) -> list[dict]:
    """Map XGBoost gain scores back to readable feature names, normalized to percentages."""
    raw_gain = booster.get_score(importance_type="gain")
    total_gain = sum(raw_gain.values()) or 1.0

    ranked = []
    for idx, name in enumerate(feature_columns):
        gain = float(raw_gain.get(f"f{idx}", 0.0))
        ranked.append({"feature": name, "gain_pct": round((gain / total_gain) * 100.0, 2)})
    ranked.sort(key=lambda item: item["gain_pct"], reverse=True)
    return ranked


def build_feature_row(account: dict, feature_columns: list[str], overrides: dict) -> np.ndarray:
    """Assemble a single inference vector strictly following schema feature order."""
    merged = {
        **account,
        "discount_offered_pct": 0,
        "priority_support_offered": 0,
        "contract_extension_days": 0,
        **overrides,
    }
    return np.array([[float(merged[col]) for col in feature_columns]], dtype=np.float32)


def verify_counterfactual_monotonicity(booster: xgb.Booster, schema: dict) -> list[dict]:
    """Verify retention levers monotonically reduce predicted churn on a high-risk account."""
    accounts = json.loads((DATA_DIR / "accounts_seed.json").read_text(encoding="utf-8"))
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

    results = []
    for label, overrides in scenarios:
        row = build_feature_row(acc, feature_columns, overrides)
        prob = float(booster.predict(xgb.DMatrix(row))[0])
        results.append({"scenario": label, "churn_probability": round(prob, 4)})

    p_base, p_disc, p_supp, p_comb = [r["churn_probability"] for r in results]
    if not (p_disc <= p_base and p_supp <= p_base and p_comb <= min(p_disc, p_supp)):
        raise AssertionError(
            f"Counterfactual monotonicity violated: base={p_base}, disc={p_disc}, "
            f"supp={p_supp}, comb={p_comb}"
        )
    return results


def package_and_verify_artifact(booster: xgb.Booster, X_sample: np.ndarray) -> Path:
    """Package `xgboost-model` at tarball root and verify round-trip reload parity."""
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    model_path = ARTIFACTS_DIR / "xgboost-model"
    tar_path = ARTIFACTS_DIR / "model.tar.gz"

    booster.save_model(str(model_path))
    with tarfile.open(tar_path, "w:gz") as tar:
        tar.add(model_path, arcname="xgboost-model")

    # Round-trip test: extract into an isolated temp dir and verify identical predictions.
    expected_preds = booster.predict(xgb.DMatrix(X_sample))
    with tempfile.TemporaryDirectory() as tmpdir:
        with tarfile.open(tar_path, "r:gz") as tar:
            members = tar.getnames()
            if members != ["xgboost-model"]:
                raise AssertionError(f"Unexpected tarball members for SageMaker: {members}")
            tar.extractall(path=tmpdir, filter="data")

        reloaded = xgb.Booster()
        reloaded.load_model(str(Path(tmpdir) / "xgboost-model"))
        reloaded_preds = reloaded.predict(xgb.DMatrix(X_sample))

    if not np.allclose(expected_preds, reloaded_preds, atol=1e-6):
        raise AssertionError("Reloaded model.tar.gz predictions diverged from trained booster.")

    return tar_path


def main() -> None:
    schema = load_schema()
    splits = load_all_splits(schema)
    params = build_xgb_params(schema)

    cv_metrics = run_cross_validation(splits.X_train, splits.y_train, params)
    booster, best_trees = train_with_early_stopping(splits, params)

    train_metrics = compute_classification_metrics(booster, splits.X_train, splits.y_train)
    val_metrics = compute_classification_metrics(booster, splits.X_val, splits.y_val)
    test_metrics = compute_classification_metrics(booster, splits.X_test, splits.y_test)
    overfit_gap_auc = round(float(train_metrics["roc_auc"]) - float(test_metrics["roc_auc"]), 4)

    importance = extract_feature_importance(booster, schema["feature_columns"])
    counterfactuals = verify_counterfactual_monotonicity(booster, schema)
    tar_path = package_and_verify_artifact(booster, splits.X_test[:25])

    report = {
        "xgboost_version": xgb.__version__,
        "best_trees": best_trees,
        "monotone_constraints": schema["monotone_constraints"],
        "cv_5fold_train": cv_metrics,
        "split_metrics": {
            "train": train_metrics,
            "val": val_metrics,
            "test_holdout": test_metrics,
        },
        "overfit_gap_auc": overfit_gap_auc,
        "feature_importance_gain_pct": importance,
        "counterfactual_sanity_check": counterfactuals,
        "artifact": {
            "path": str(tar_path),
            "size_bytes": tar_path.stat().st_size,
            "model_tar_sha256": sha256_file(tar_path),
            "schema_sha256": sha256_file(DATA_DIR / "schema.json"),
            "roundtrip_verified": True,
        },
    }
    (ARTIFACTS_DIR / "metrics.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    print("Validated XGBoost training & packaging completed:")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
