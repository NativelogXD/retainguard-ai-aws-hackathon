import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CloseIcon } from "./Icons";

export interface TourStep {
  id: string;
  selector: string;
  mobileSelector?: string;
  title: string;
  body: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    id: "sidebar",
    selector: '[data-tour="sidebar"]',
    mobileSelector: '[data-tour="mobile-companies"]',
    title: "Cartera de empresas",
    body: "Elige una cuenta para abrir su espacio o explora el directorio completo.",
  },
  {
    id: "tabs",
    selector: '[data-tour="tabs"]',
    title: "Chat, cuenta e historial",
    body: "Alterna entre la conversación, el perfil comercial y las propuestas por aprobar.",
  },
  {
    id: "chat",
    selector: '[data-tour="chat"]',
    title: "Recomendaciones claras",
    body: "Revisa el impacto financiero de cada opción y aprueba o rechaza desde el mismo hilo.",
  },
  {
    id: "composer",
    selector: '[data-tour="composer"]',
    title: "Pregunta o fija presupuesto",
    body: "Escribe tu consulta comercial o indica un tope máximo de incentivo en USD.",
  },
];

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface OnboardingTourProps {
  open: boolean;
  onDismiss: () => void;
  onComplete: () => void;
}

export function OnboardingTour({
  open,
  onDismiss,
  onComplete,
}: OnboardingTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const step = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0];

  const measureTarget = useCallback(() => {
    if (!open) return;
    const isNarrow = window.innerWidth < 960;
    const selector =
      isNarrow && step.mobileSelector ? step.mobileSelector : step.selector;
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) {
      setTargetRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) {
      setTargetRect(null);
      return;
    }
    const pad = 6;
    setTargetRect({
      top: Math.max(4, r.top - pad),
      left: Math.max(4, r.left - pad),
      width: Math.min(window.innerWidth - 8, r.width + pad * 2),
      height: Math.min(window.innerHeight - 8, r.height + pad * 2),
    });
  }, [open, step.mobileSelector, step.selector]);

  useEffect(() => {
    if (open) {
      setStepIndex(0);
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    measureTarget();
    const onResize = () => measureTarget();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
    };
  }, [open, stepIndex, measureTarget]);

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onDismiss]);

  if (!open) return null;

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  // Position the coachmark card cleanly near the spotlight without leaving viewport.
  const cardWidth = Math.min(340, window.innerWidth - 24);
  const estimatedHeight = window.innerWidth < 640 ? 228 : 200;
  let cardTop = Math.max(16, (window.innerHeight - estimatedHeight) / 2);
  let cardLeft = Math.max(12, (window.innerWidth - cardWidth) / 2);

  if (targetRect) {
    const spaceRight = window.innerWidth - (targetRect.left + targetRect.width);
    const spaceBelow = window.innerHeight - (targetRect.top + targetRect.height);
    const spaceAbove = targetRect.top;

    if (step.id === "sidebar" && spaceRight >= cardWidth + 24) {
      cardLeft = targetRect.left + targetRect.width + 16;
      cardTop = Math.min(
        window.innerHeight - estimatedHeight - 16,
        Math.max(16, targetRect.top + 36)
      );
    } else if (step.id === "composer" && spaceAbove >= estimatedHeight + 16) {
      cardTop = targetRect.top - estimatedHeight - 14;
      cardLeft = Math.min(
        window.innerWidth - cardWidth - 12,
        Math.max(12, targetRect.left + (targetRect.width - cardWidth) / 2)
      );
    } else if (spaceBelow >= estimatedHeight + 16) {
      cardTop = targetRect.top + targetRect.height + 14;
      cardLeft = Math.min(
        window.innerWidth - cardWidth - 12,
        Math.max(12, targetRect.left + (targetRect.width - cardWidth) / 2)
      );
    } else if (spaceAbove >= estimatedHeight + 16) {
      cardTop = targetRect.top - estimatedHeight - 14;
      cardLeft = Math.min(
        window.innerWidth - cardWidth - 12,
        Math.max(12, targetRect.left + (targetRect.width - cardWidth) / 2)
      );
    }
  }

  return (
    <div className="tour-layer" role="presentation">
      {targetRect ? (
        <div
          className="tour-spotlight"
          aria-hidden="true"
          style={{
            top: `${targetRect.top}px`,
            left: `${targetRect.left}px`,
            width: `${targetRect.width}px`,
            height: `${targetRect.height}px`,
          }}
        />
      ) : (
        <div className="tour-dim-fallback" aria-hidden="true" />
      )}

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-step-title"
        tabIndex={-1}
        className="tour-card"
        style={{
          top: `${Math.round(cardTop)}px`,
          left: `${Math.round(cardLeft)}px`,
          width: `${cardWidth}px`,
        }}
      >
        <div className="tour-card__head">
          <span className="tour-card__step tabular-nums">
            {stepIndex + 1} de {TOUR_STEPS.length}
          </span>
          <button
            type="button"
            className="tour-skip-btn"
            onClick={onDismiss}
          >
            Omitir tutorial
          </button>
          <button
            type="button"
            className="icon-btn tour-close-btn"
            onClick={onDismiss}
            aria-label="Cerrar guía rápida"
          >
            <CloseIcon />
          </button>
        </div>

        <h2 id="tour-step-title" className="tour-card__title">
          {step.title}
        </h2>
        <p className="tour-card__body">{step.body}</p>

        <div className="tour-card__actions">
          {!isFirst ? (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
            >
              Anterior
            </button>
          ) : (
            <span />
          )}

          {isLast ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={onComplete}
            >
              Empezar
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() =>
                setStepIndex((prev) =>
                  Math.min(TOUR_STEPS.length - 1, prev + 1)
                )
              }
            >
              Siguiente
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
