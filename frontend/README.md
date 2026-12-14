# Frontend de RetainGuard

Aplicación web de una sola página (React 19, Vite y TypeScript) publicada en `https://d1ndmr5a2jq4dm.cloudfront.net` para equipos comerciales y de Customer Success que gestionan carteras de cuentas B2B, evalúan opciones de retención en lenguaje de negocio y aprueban propuestas dentro de política.

## Inicio rápido

1. Instalar dependencias dentro de `frontend/`:

```powershell
cd frontend
npm install
```

2. Iniciar el servidor local de desarrollo:

```powershell
npm.cmd run dev
```

3. Compilar la versión de producción en `frontend/dist/` y previsualizar en local:

```powershell
npm.cmd run build
npm.cmd run preview -- --port 4173
```

### Variable de entorno

| Variable | Valor por defecto | Propósito |
|---|---|---|
| `VITE_API_BASE_URL` | `https://3j2fk4zrbj.execute-api.us-east-2.amazonaws.com` | URL base del backend HTTP consumido por `src/services/api.ts`. |

## Principios de producto y diseño (`Operate` + `distill` + `onboard`)

El diseño se documenta antes del código en [PRODUCT.md](./PRODUCT.md) y [DESIGN.md](./DESIGN.md) bajo tres principios operativos:

- **Espacio comercial enfocado (`Operate`):** navegación lateral izquierda para cuentas B2B (`268 px`, colapsable en escritorio y cajón accesible en móvil) junto a un directorio escalable a pantalla completa (**Todas las empresas**) con búsqueda en tiempo real, filtros por plan y nivel de atención, y ordenamiento por riesgo, ingreso anual o nombre.
- **Vistas dedicadas por empresa (`distill`):** cada cuenta tiene su espacio de trabajo con tres pestañas (`Chat`, `Cuenta` e `Historial`), manteniendo hilos de conversación independientes por empresa, ficha ejecutiva con indicadores comerciales y registro auditable de propuestas con aprobación o rechazo explícito.
- **Guía inicial omitible (`onboard`):** tutorial interactivo de 4 pasos (`OnboardingTour`) en el primer ingreso con botón **Omitir tutorial**, cierre con tecla `Escape`, persistencia en `localStorage` (`retainguard:tour:v2`) y repetición bajo demanda desde **Guía rápida**.
- **Cero exposición de infraestructura en la UI:** la interfaz habla exclusivamente en español comercial neutro; no muestra nombres de servicios cloud, modelos internos, bases de datos, regiones, latencias, tokens, costos de inferencia ni versiones técnicas.

## Arquitectura del frontend

| Ruta | Responsabilidad |
|---|---|
| `PRODUCT.md` y `DESIGN.md` | Definición de producto, restricciones comerciales, paleta mineral-índigo, contraste WCAG AA y decisiones visuales (`ENERGY 2 / RHYTHM 2 / MOTION 2`). |
| `index.html` y `public/favicon.svg` | Documento `lang="es"`, `<meta name="color-scheme" content="light dark">`, script anti-FOUC para tema persistido y favicon geométrico propio. |
| `src/App.tsx` | Contenedor principal en columna (`100dvh`), estado de cuenta activa, hilos por empresa (`turnsByAccount`), pestañas `Chat`/`Cuenta`/`Historial` y disparo del tutorial. |
| `src/components/Sidebar.tsx` | Barra lateral izquierda B2B con búsqueda instantánea, acceso a **Todas las empresas**, indicador compacto de atención, **Guía rápida** y selector de tema (`Claro` / `Oscuro`). |
| `src/components/PortfolioDirectory.tsx` | Directorio completo de la cartera con búsqueda, filtros (`Enterprise`, `Growth`, `Starter`; `Atención prioritaria`, `Estables`) y ordenamiento. |
| `src/components/AccountProfileView.tsx` | Pestaña **Cuenta** con ingreso anual (ARR), antigüedad, variación de uso, tickets abiertos, alertas SLA, retraso de pago, tope de descuento y acceso directo al chat. |
| `src/components/ActionHistory.tsx` | Pestaña **Historial** con propuestas registradas por empresa, actualización manual y controles directos de aprobación o rechazo para borradores pendientes. |
| `src/components/ChatComposer.tsx` | Barra de conversación centrada, curva (`border-radius: 22px`) y translúcida, anclada en el pie flexible sin solapar sugerencias ni mensajes, con tope opcional en USD. |
| `src/components/AssistantTurn.tsx` y `LoadingTurn.tsx` | Respuesta conversacional con revelado progresivo (`requestAnimationFrame`), estado de carga secuencial accesible (`aria-live="polite"`) y widgets estructurados de negocio. |
| `src/components/HitlApprovalPanel.tsx` y `ScenarioTable.tsx` | Tarjeta de aprobación humana dentro del hilo (con nota opcional) y comparativa expandible (`<details>`) de opciones comerciales y ARR protegido. |
| `src/components/OnboardingTour.tsx` | Mini-tutorial guiado de 4 pasos (`sidebar`, `tabs`, `chat`, `composer`) omitible con clic o `Escape` y repetible desde la barra lateral. |
| `src/components/MarkdownText.tsx` e `Icons.tsx` | Renderizado limpio de formato comercial y conjunto de iconos SVG geométricos con trazo uniforme (`1.75 px`). |
| `src/hooks/useTheme.ts` y `useProgressiveText.ts` | Sincronización de tema claro/oscuro (`color-scheme`, `localStorage`, preferencia del sistema) y revelado progresivo respetando `prefers-reduced-motion: reduce`. |
| `src/services/api.ts`, `src/types/api.ts`, `src/utils/format.ts` y `src/utils/sanitize.ts` | Cliente HTTP tipado, contratos de datos, formateo tabular comercial y saneamiento de salida para evitar fugas técnicas en pantalla. |
| `src/styles/tokens.css` y `src/styles/app.css` | Tokens `light-dark()`, capas CSS, animaciones `@starting-style`, `::details-content` y diseño adaptable por `@container`. |

## Estándares visuales y verificación

- **Paleta y contraste (WCAG AA):** neutros minerales con azul pizarra (`#2B4C8C` / `#8BB4F8`), ciruela iris (`#5B4696` / `#BEB2FA`) y acento índigo (`#4B3F8F` / `#A79DF6`). Validado con `contrast-check.py` en ambos temas: `48/48` pares de texto (mínimo `6.56:1`) y `10/10` pares de controles y foco (mínimo `3.87:1`).
- **Tipografía:** `Bricolage Grotesque` para encabezados y `DM Sans` con `tabular-nums` para lectura comercial y cifras alineadas, sin fuentes monoespaciadas decorativas ni emojis.
- **Límite de cristal:** `backdrop-filter: blur(18px)` aplicado únicamente sobre `.composer-bar`; el resto de superficies se mantienen opacas y legibles.
- **Calidad verificada en navegador:** probado en Chromium en `1440×900`, `1280×800`, `820×1024` y `375×812` en modos claro y oscuro con `0` errores de consola o CORS, `0` desbordamiento horizontal, objetivos táctiles mínimos de `44×44 px` en móvil y cero fugas de infraestructura en el DOM renderizado.
