# Sección de Agentes IA (`backend/src/agents/`)

Concentra toda la inteligencia agéntica, las herramientas determinísticas y el auditor independiente de **RetainGuard AI** (Bootcamp AWS Clase 7 + Tokyo AI Engineering Lectures 3, 4, 6 y 8).

---

## Archivos y Responsabilidad

| Archivo | Rol | Detalle clave |
|---|---|---|
| `agent.py` | **Orquestador (`run_copilot`)** | Revisa caché TTL en `RetainGuardCache` (`HIT = USD 0.00`), inicializa `BedrockModel` (`us.amazon.nova-lite-v1:0`, `max_tokens=600`) + `Strands Agent`, limpia etiquetas `<thinking>`/`<response>` (`clean_model_output`), extrae tokens/costo real y emite logs JSON de 4 capas (`System`, `Behavior`, `Quality`, `FinOps`). |
| `tools.py` | **Las 3 herramientas `@tool` + `ToolContext`** | Superficie mínima sin *Harness Tax* con inyección de dependencias y tope duro de 4 simulaciones por consulta:<br>1. `consultar_cuenta_b2b`: lectura solo lectura en `RetainGuardAccounts` con `hint` accionable ante errores.<br>2. `simular_retencion_sagemaker`: invoca `retainguard-churn-endpoint` en SageMaker Serverless y calcula ARR salvado, costo e impacto neto en USD en Python puro.<br>3. `crear_borrador_accion_hitl`: bloquea en código descuentos mayores a `max_discount_policy_pct` (`POLICY_VIOLATION`) y registra solo `PENDING_APPROVAL` en `RetainGuardActions`. |
| `verifier.py` | **Verificador Independiente (`verify_recommendation`)** | Auditor determinístico post-respuesta (USD 0 extra) con contrato `reason → verdict` (`pass`, `fail`, `unsure`): comprueba evidencia real de herramientas, citas numéricas de SageMaker, respeto a políticas comerciales/HITL y escalamiento automático a `unsure` cuando el ROI neto es `<= USD 0` o excede el presupuesto tope. |

---

## Flujo de Ejecución del Agente

1. **Caché (`RetainGuardCache`)**: Si existe respuesta vigente para `(cuenta, pregunta, presupuesto, bundle_version)` → retorna `HIT` en ~500 ms y USD 0.00.
2. **Loop Strands (`agent(user_prompt)`)**:
   - Bedrock pide `consultar_cuenta_b2b` → Python lee DynamoDB y devuelve `toolResult`.
   - Bedrock pide 2–3 llamadas a `simular_retencion_sagemaker` → Python invoca SageMaker Serverless, calcula `net_value_usd` y devuelve cada `toolResult`.
   - Bedrock pide `crear_borrador_accion_hitl` → Python valida política, escribe `PENDING_APPROVAL` y devuelve `action_id`.
   - Bedrock redacta el plan ejecutivo final en español.
3. **Limpieza + Auditoría + Telemetría**: `clean_model_output` → `verify_recommendation` → log JSON de 4 capas → guardado en caché solo si `verdict == "pass"`.
