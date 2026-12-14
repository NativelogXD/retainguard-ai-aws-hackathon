# Módulo de Infraestructura (`infra/`) — AWS CDK (TypeScript)

Define y despliega la infraestructura reproducible de **RetainGuard AI** en AWS (región por defecto `us-east-2`) usando **AWS CDK v2**.

---

## Organización de Archivos y Funcionalidad

| Archivo | Qué hace | Recursos AWS que gestiona |
|---|---|---|
| `bin/infra.ts` | Punto de entrada de la app CDK. Fija cuenta/región, aplica etiquetas FinOps globales (`Project`, `Environment`, `ManagedBy`) y conecta `DataStack → ApiStack`. | App CDK completa |
| `lib/data-stack.ts` | Capa de almacenamiento y bases de datos (Clase 5). Importa el bucket ML existente y crea almacenamiento con `PAY_PER_REQUEST` y `DESTROY`. | `RetainGuardWebBucket` (S3 privado `BLOCK_ALL` + SSL), `RetainGuardAccounts`, `RetainGuardActions` (+ GSI `byAccountIndex`), `RetainGuardCache` (TTL `expires_at`) |
| `lib/api-stack.ts` | Capa serverless de cómputo y red (Clases 4 y 7). Asigna permisos IAM de mínimo privilegio (cuentas solo lectura, Bedrock Nova Lite y endpoint SageMaker exactos). | Lambda `RetainGuardCopilotFn` (`Python 3.12`, `arm64`, `1024 MB`), LogGroup (7 días), API Gateway HTTP API (5 rutas + CORS) y Function URL |
| `test/infra.test.ts` | Pruebas unitarias Jest (`Template.fromStack`, Stage 0 sin llamadas a AWS). Valida bloqueo público S3, tablas/GSI/TTL, arquitectura `arm64`, IAM acotado y las 5 rutas HTTP. | 4 assertions automáticas |

---

## Comandos Rápidos (desde `hackaton/infra/`)

```powershell
npx.cmd tsc --noEmit
npm.cmd test
npx.cmd cdk synth --strict
npx.cmd cdk diff ApiStack
npx.cmd cdk deploy DataStack ApiStack
```
