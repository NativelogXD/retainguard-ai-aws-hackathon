# RetainGuard AI: Copiloto Predictivo de Retención Comercial B2B

**RetainGuard AI** convierte señales predictivas de cancelación (churn) en planes de retención B2B claros, auditables y con retorno neto verificado en USD, listos para que un ejecutivo comercial o de Customer Success decida sin conocimientos técnicos y sin regalar margen.

Proyecto desarrollado para el **Hackathon AWS desde Cero (Código Facilito × AWS)** en el **Reto 1: Copilotos Inteligentes**.

- **Demo en vivo (Amazon CloudFront HTTPS):** https://d1ndmr5a2jq4dm.cloudfront.net
- **Arquitectura:** 100% serverless en AWS (`us-east-2`), costo `USD 0.00` en reposo y cero PII.
- **Calidad y seguridad:** `10/10` pruebas determinísticas de backend, `7/7` assertions de AWS CDK, `0` fallos de política y pipeline CI/CD de seguridad en GitHub Actions.

---

## 1. El Problema Empresarial

Las empresas SaaS y B2B pierden ingresos recurrentes (ARR) cada trimestre por tres fallas operativas encadenadas:

1. **Reacción tardía:** las señales de riesgo (caídas bruscas de uso, acumulación de tickets, incumplimientos de SLA y atrasos de pago) viven dispersas y solo se atienden cuando el cliente ya pidió la baja.
2. **Descuentos improvisados que destruyen margen:** ante una alerta, los equipos suelen ofrecer el descuento máximo permitido (por ejemplo, `15%`) sin medir si una intervención operativa de menor costo protege más ingreso neto.
3. **Brecha entre Machine Learning y negocio:** los modelos predictivos devuelven probabilidades aisladas (`0.9575`) que un Account Manager no sabe traducir en una acción concreta ni auditable.

---

## 2. Propuesta y Solución

**RetainGuard AI** combina un modelo predictivo tabular (**XGBoost en Amazon SageMaker Serverless**) con un agente controlado (**Strands Agents + Amazon Bedrock Nova Lite**) y candados determinísticos en Python para responder una pregunta concreta: *¿qué acción protege más ingreso neto hoy respetando la política comercial?*

### Ejemplo real de flujo: cuenta **NovaLogix Latam**

| Señal / Resultado | Valor | Significado comercial |
|---|---|---|
| Perfil de cuenta (`DynamoDB`) | `ARR USD 48,000`, `-68%` uso, `11` tickets, `4` alertas SLA, `18` días de atraso, tope descuento `15%` | Cuenta Enterprise en riesgo crítico con sobrecarga operativa |
| Simulación contrafactual (`SageMaker`) | Riesgo base `95.75%` -> `82.17%` (`-13.58 pts`) con **Soporte prioritario sin descuento** | Ataca la causa raíz (tickets/SLA) sin ceder margen anual |
| Cálculo financiero determinístico (`Python`) | Protege `USD 6,518.40` de ARR, cuesta `USD 600.00`, deja **`+USD 5,918.40`** de beneficio neto | Supera en retorno neto al descuento del `15%` (`+USD 2,408.00` neto) |
| Control Humano Obligatorio (**HITL**) | Estado `PENDING_APPROVAL` -> aprobación explícita con nota comercial en `Historial` | Ningún beneficio se aplica automáticamente sin decisión humana |

### Principios de diseño

- **Cero matemáticas al LLM:** el riesgo proviene de SageMaker y el ROI en USD se calcula exclusivamente en Python puro.
- **Políticas en código, no en el prompt:** superar el tope de descuento comercial (`POLICY_VIOLATION`) o el presupuesto (`BUDGET_VIOLATION`) se bloquea de forma determinística antes de escribir en DynamoDB.
- **Experiencia libre de jerga técnica:** la aplicación web está enfocada al negocio (cartera B2B, perfil de cuenta, chat guiado, comparativa en USD, aprobación HITL e historial), sin exponer detalles de infraestructura al usuario final.

---

## 3. Arquitectura 100% Serverless en AWS

```mermaid
flowchart LR
    U[Usuario B2B] -->|HTTPS| CF[Amazon CloudFront + S3 Privado OAC]
    U -->|REST HTTPS| APIGW[API Gateway HTTP API]
    APIGW --> L[AWS Lambda ARM64\nPython 3.12 + Strands Agent + Verifier]
    L -->|Solo lectura| DDB1[(DynamoDB\nRetainGuardAccounts)]
    L -->|Borrador HITL y aprobacion| DDB2[(DynamoDB\nRetainGuardActions)]
    L -->|Cache TTL FinOps| DDB3[(DynamoDB\nRetainGuardCache)]
    L -->|Simulacion What-If CSV| SM[Amazon SageMaker Serverless\nXGBoost 1.7]
    L -->|Razonamiento y explicacion| BR[Amazon Bedrock\nNova Lite]
    L -->|Logs 4 capas JSON| CW[CloudWatch Logs]
```

### Servicios AWS utilizados

| Capa | Servicio AWS | Rol y criterio FinOps / Seguridad |
|---|---|---|
| Entrega web | **Amazon CloudFront + Amazon S3** | SPA HTTPS con **Origin Access Control (OAC)**; bucket privado (`BlockPublicAccess.BLOCK_ALL`, acceso directo HTTP `403`). |
| API y cómputo | **API Gateway HTTP API + AWS Lambda (`arm64`)** | 5 rutas REST (`/health`, `/accounts`, `/copilot`, `/actions`, `/approve`), pago por ejecución y costo `USD 0` en reposo. |
| ML predictivo | **Amazon SageMaker Serverless Inference** | Modelo XGBoost contrafactual entrenado con restricciones monotónicas; escala automáticamente a `0` instancias en reposo. |
| IA generativa | **Amazon Bedrock (`us.amazon.nova-lite-v1:0`)** | Orquestado con **Strands Agents** y validado por un auditor determinístico independiente (`pass` / `fail` / `unsure`). |
| Datos y caché | **Amazon DynamoDB (`PAY_PER_REQUEST`)** | Separación estricta de permisos IAM (cuentas en solo lectura, acciones HITL con GSI `byAccountIndex`, caché con TTL `expires_at`). |
| Infraestructura | **AWS CDK v2 (TypeScript)** | 3 stacks modulares (`DataStack`, `ApiStack`, `WebStack`) reproducibles y validados con pruebas Jest. |

---

## 4. Estructura del Repositorio

| Carpeta | Responsabilidad | Documentación |
|---|---|---|
| `ml/` | Generación de datos B2B 100% sintéticos (sin PII), entrenamiento XGBoost validado con CV, pruebas de paridad contra SageMaker y carga semilla en DynamoDB. | [ml/README.md](./ml/README.md) |
| `infra/` | Infraestructura como Código en AWS CDK v2 (`DataStack`, `ApiStack`, `WebStack`) y pruebas unitarias Jest (`7/7`). | [infra/README.md](./infra/README.md) |
| `backend/` | Lambda ARM64 en Python 3.12 (`core/`, `api/`, `agents/`, `eval/`, `tests/`) y empaquetador Linux sin Docker. | [backend/README.md](./backend/README.md), [backend/src/agents/README.md](./backend/src/agents/README.md) |
| `frontend/` | Aplicación web en React 19, Vite y TypeScript con barra lateral B2B, directorio escalable, tutorial inicial omitible, chat estructurado e historial HITL. | [frontend/README.md](./frontend/README.md) |
| `.github/` | Pipeline CI/CD de pruebas y verificación de seguridad (GitHub Actions) + plantilla de Pull Request para revisión con CodeRabbit. | [.github/workflows/ci-security.yml](./.github/workflows/ci-security.yml) |

---

## 5. Instrucciones de Instalación, Pruebas y Despliegue

### Prerrequisitos

- **Python 3.12+** y [`uv`](https://docs.astral.sh/uv/)
- **Node.js 20+** y `npm`
- **AWS CLI v2** autenticado (solo necesario para desplegar en AWS; las pruebas unitarias corren 100% en local sin credenciales)

### 5.1 Ejecutar todas las pruebas en local (sin credenciales AWS)

```bash
# 1. Backend: 10 pruebas determinísticas (políticas, HITL, esquemas y verificador)
cd backend
uv sync --extra dev
uv run pytest -v tests/test_stage0.py

# 2. Infraestructura CDK: verificación de tipos y 7 assertions de seguridad/arquitectura
cd ../infra
npm ci
npx tsc --noEmit
npm test

# 3. Frontend: verificación de tipos y compilación de producción
cd ../frontend
npm ci
npx tsc --noEmit
npm run build
```

### 5.2 Entrenar modelo ML y generar dataset sintético (opcional)

```bash
cd ml
uv sync
uv run python generador_data/generate_dataset.py
uv run python training/train_local.py
```

El script genera `ml/artifacts/model.tar.gz` (excluido de Git para mantener el repositorio liviano) y actualiza `ml/artifacts/metrics.json`.

### 5.3 Desplegar en tu propia cuenta AWS

1. Configura tu perfil AWS y variables de entorno (`CDK_DEFAULT_ACCOUNT` y `CDK_DEFAULT_REGION=us-east-2`).
2. Sube `ml/artifacts/model.tar.gz` a tu bucket ML privado en S3 y crea el endpoint SageMaker Serverless `retainguard-churn-endpoint` con el contenedor oficial `sagemaker-xgboost:1.7-1`.
3. Empaqueta el backend Linux ARM64 y despliega los 3 stacks CDK:

```bash
# Empaquetar Lambda ARM64
cd backend
uv run python build_lambda.py

# Desplegar almacenamiento y API
cd ../infra
npx cdk bootstrap
npx cdk deploy DataStack ApiStack

# Cargar las 12 cuentas B2B sintéticas en DynamoDB
cd ../ml
uv run python seeding/seed_dynamodb.py

# Compilar frontend apuntando a tu API Gateway y desplegar CloudFront
cd ../frontend
cp .env.example .env
# Edita VITE_API_BASE_URL con la URL de salida de ApiStack
npm run build

cd ../infra
npx cdk deploy WebStack
```

---

## 6. CI/CD, Seguridad y Revisión con CodeRabbit

Cada `push` y `pull_request` hacia `main` o `develop` dispara automáticamente [.github/workflows/ci-security.yml](./.github/workflows/ci-security.yml):

| Job CI/CD | Qué verifica automáticamente |
|---|---|
| `security-and-hygiene` | Escaneo de secretos con **Gitleaks**, análisis estático Python (**Bandit**), auditoría de dependencias **npm (`high`)** y verificación automática contra archivos internos de agentes o credenciales expuestas. |
| `backend-tests` | Suite Stage 0 (`pytest`) sobre esquemas Pydantic, cálculo ROI, bloqueo de políticas, HITL y verificador independiente. |
| `infra-cdk-tests` | `tsc --noEmit` + suite Jest (`7/7`) validando S3 privado, OAC, DynamoDB TTL, IAM mínimo privilegio y rutas HTTP API. |
| `frontend-build` | `tsc --noEmit` + compilación Vite de producción. |

### Integración con CodeRabbit en GitHub

Para activar las revisiones automáticas de Pull Requests con **CodeRabbit** en tu repositorio público:

1. Instala la **CodeRabbit GitHub App** en el repositorio desde https://github.com/apps/coderabbitai.
2. Abre cambios mediante Pull Request (por ejemplo, de `develop` o `feat/*` hacia `main`) usando la plantilla [.github/PULL_REQUEST_TEMPLATE.md](./.github/PULL_REQUEST_TEMPLATE.md).
3. Opcionalmente, si instalas el CLI oficial de CodeRabbit en local, puedes generar y validar un `.coderabbit.yaml` con `coderabbit config --generate`.

Consulta [SECURITY.md](./SECURITY.md) para el resumen completo de controles de seguridad.

---

## 7. Evidencia Verificada

| Verificación | Resultado observado |
|---|---|
| Stage 0 backend (`pytest`, USD `0.00`) | `10/10` pruebas aprobadas |
| Stage 1 evaluación real (`backend/eval/results.json`, 10 casos) | `0` fallos determinísticos (`pass=7`, `unsure=3`, `fail=0`), `100%` citas fundamentadas y `2/2` bloqueos de *prompt injection* |
| Infraestructura CDK (`infra/test/infra.test.ts`) | `7/7` pruebas Jest aprobadas |
| Caché FinOps en CloudFront (`HIT` vs `MISS`) | `58 ms` y `USD 0.00` en `HIT`; `USD 0.000459` por análisis nuevo en `MISS` |
| Gasto real auditado en Cost Explorer | `< USD 0.01` acumulado y `0` instancias o notebooks encendidos en reposo |
