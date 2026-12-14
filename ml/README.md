# Módulo ML (`ml/`) — Datos, Entrenamiento XGBoost, SageMaker y Seed

Contiene todo el ciclo de Machine Learning del proyecto aislado en Python 3.12 con `uv` (`xgboost 1.7.6` compatible con el contenedor oficial de AWS SageMaker `sagemaker-xgboost:1.7-1`).

---

## Organización de Carpetas y Funcionalidad

| Ruta | Qué hace | Salida / Efecto |
|---|---|---|
| `pyproject.toml` | Define el entorno aislado Python 3.12 (`xgboost 1.7.x`, `pandas`, `scikit-learn`, `boto3`, `botocore[crt]`). | `.venv/` local reproducible |
| `generador_data/generate_dataset.py` | Genera 3,000 registros B2B sintéticos (cero PII) con split estratificado 70/15/15 y 3 palancas contrafactuales explícitas. | `data/train.csv`, `val.csv`, `test.csv`, `schema.json`, `accounts_seed.json` |
| `training/train_local.py` | Entrena XGBoost con `StratifiedKFold` (5-fold CV), `early_stopping`, restricciones monotónicas (`monotone_constraints`), evaluación en `test.csv` intacto y verificación *round-trip* del paquete. | `artifacts/xgboost-model`, `artifacts/model.tar.gz` (`38.6 KB`), `artifacts/metrics.json` |
| `sagemaker_test/test_sagemaker_endpoint.py` | Envía 4 escenarios contrafactuales reales (`text/csv`) al endpoint `retainguard-churn-endpoint` en `us-east-2` y verifica paridad contra local (`abs_diff = 0.0`). | Reporte JSON en consola |
| `seeding/seed_dynamodb.py` | Convierte `float → Decimal` y carga de forma idempotente las 12 cuentas ficticias (`accounts_seed.json`) en `RetainGuardAccounts`. | 12 ítems en DynamoDB (`us-east-2`) |
| `data/` | Splits CSV sin encabezados (target en columna 0), contrato `schema.json` y semilla `accounts_seed.json`. | Consumido por `training/` y `seeding/` |
| `artifacts/` | Reporte `metrics.json` con hashes SHA-256; el tarball `model.tar.gz` se genera localmente con `train_local.py`. | Subido a `s3://retainguard-ml-<AWS_ACCOUNT_ID>-us-east-2/models/model.tar.gz` |

---

## Comandos Rápidos (desde `hackaton/ml/`)

```powershell
.\.venv\Scripts\python.exe generador_data\generate_dataset.py
.\.venv\Scripts\python.exe training\train_local.py
.\.venv\Scripts\python.exe sagemaker_test\test_sagemaker_endpoint.py
.\.venv\Scripts\python.exe seeding\seed_dynamodb.py
```
