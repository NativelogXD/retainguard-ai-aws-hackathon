# Política de Seguridad — RetainGuard AI

## Controles implementados en el proyecto

- **Cero credenciales en el repositorio:** no se almacenan claves AWS, tokens ni archivos `.env` en Git; CI ejecuta escaneo automático con **Gitleaks**.
- **Datos 100% sintéticos (cero PII):** las 12 cuentas B2B y los 3,000 registros de entrenamiento de `ml/` son completamente ficticios.
- **IAM de mínimo privilegio:** la función Lambda tiene acceso de solo lectura a `RetainGuardAccounts`, escritura acotada a `RetainGuardActions` y `RetainGuardCache`, e invocación restringida al modelo Bedrock Nova Lite y al endpoint SageMaker exacto.
- **Almacenamiento privado:** el bucket S3 del frontend bloquea todo acceso público (`BlockPublicAccess.BLOCK_ALL`) y solo sirve contenido mediante **CloudFront Origin Access Control (OAC)** sobre HTTPS.
- **Políticas determinísticas + HITL:** los límites de descuento comercial y presupuesto se validan en Python puro antes de persistir borradores; ninguna acción de retención se ejecuta sin aprobación humana explícita.
- **Análisis estático continuo:** GitHub Actions ejecuta **Bandit** (Python SAST) y `npm audit` (frontend e infraestructura) en cada push y Pull Request.

## Reporte de vulnerabilidades

Si detectas un problema de seguridad en este repositorio, abre un reporte privado mediante GitHub Security Advisories o contacta al mantenedor del repositorio evitando exponer secretos en issues públicos.
