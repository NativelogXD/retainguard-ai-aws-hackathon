# Módulo Backend (`backend/`) — Core, Agentes IA, API y Evaluaciones

Backend serverless Python 3.12 (`uv`) separado en capas claras: configuración/contratos (`core/`), sección de agentes (`agents/`), transporte HTTP/Lambda (`api/`), evaluaciones híbridas (`eval/`) y pruebas unitarias 0-costo (`tests/`).

---

## Organización de Carpetas y Funcionalidad

| Ruta | Capa | Qué hace |
|---|---|---|
| `src/core/config.py` | Core | Constantes AWS (`us-east-2`, modelo `us.amazon.nova-lite-v1:0`, tablas DynamoDB, endpoint SageMaker), `SYSTEM_PROMPT`, frenos FinOps (`max_tokens=600`) y `bundle_version`. |
| `src/core/schemas.py` | Core | Contratos estrictos Pydantic v2 (`B2BAccount`, `SimulationInput`, `ScenarioOutcome`, `VerifierResult`, `DraftActionInput`, `CopilotRequest`, `ApprovalRequest`, `ObservabilityTelemetry`, `CopilotResponse`). |
| `src/agents/` | **Agentes IA** | Orquestador Strands + Bedrock, 3 herramientas determinísticas y verificador independiente. Ver [src/agents/README.md](./src/agents/README.md). |
| `src/api/handlers.py` | API / Lambda | Router de AWS Lambda para API Gateway HTTP API v2: `GET /health`, `GET /accounts`, `GET /accounts/{id}/actions` (GSI `byAccountIndex`), `POST /copilot` y `POST /approve` (HITL). |
| `src/api/local_app.py` | API Local | Servidor FastAPI local que expone exactamente las mismas funciones para desarrollo rápido. |
| `src/handlers.py` | Compatibilidad | Re-exporta `lambda_handler` desde `src.api.handlers` para mantener estable el entrypoint configurado en AWS Lambda. |
| `build_lambda.py` | Empaquetado | Descarga wheels compiladas para Linux `aarch64` (`arm64`) en `dist_lambda/` usando `uv` sin Docker. |
| `tests/test_stage0.py` | Tests Stage 0 | 6 pruebas unitarias en memoria (USD 0.00): errores con `hint`, ROI determinístico, bloqueo *prompt injection*, borrador HITL, verificador y limpieza XML de Nova Lite. |
| `eval/cases.jsonl` y `eval/judge.py` | Eval Stage 1 | Suite híbrida de 10 casos (normales, presupuesto tope, *prompt injection*, cuentas inexistentes) evaluados por verificador en código + juez Bedrock Nova Lite (`reason → pass/fail/unsure`). |

---

## Comandos Rápidos (desde `hackaton/backend/`)

```powershell
# Pruebas unitarias Stage 0 (USD 0.00)
.\.venv\Scripts\python.exe -m pytest -v

# Re-empaquetar bundle ARM64 para AWS Lambda
.\.venv\Scripts\python.exe build_lambda.py

# Servidor local FastAPI
uv run uvicorn src.api.local_app:app --reload --port 8000

# Evaluación híbrida Stage 1 (smoke de 3 casos)
.\.venv\Scripts\python.exe eval\judge.py --limit 3
```
