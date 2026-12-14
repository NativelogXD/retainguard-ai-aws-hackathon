## Resumen del cambio

- **Qué resuelve:**
- **Módulos afectados:** `ml/` | `infra/` | `backend/` | `frontend/` | `.github/`

## Checklist de calidad y seguridad

- [ ] Pruebas unitarias ejecutadas y en verde (`pytest`, `npm test` en `infra/`, `npm run build` en `frontend/`).
- [ ] Sin secretos, claves AWS, archivos `.env`, rutas locales ni archivos internos de agentes en el diff.
- [ ] Sin datos personales reales (PII) en código, pruebas o fixtures.
- [ ] Comentarios de **CodeRabbit** revisados y resueltos antes de hacer merge.
