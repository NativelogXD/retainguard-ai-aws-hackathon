import { useEffect, useState } from "react";

const PROGRESS_STEPS = [
  "Revisando historial de la cuenta...",
  "Pensando opciones de retención...",
  "Calculando impacto comercial...",
  "Preparando recomendación...",
];

export function LoadingTurn() {
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setStepIndex((prev) =>
        prev < PROGRESS_STEPS.length - 1 ? prev + 1 : prev
      );
    }, 2400);

    return () => window.clearInterval(interval);
  }, []);

  return (
    <div
      className="loading-turn"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="typing-dots" aria-hidden="true">
        <span className="typing-dots__dot" />
        <span className="typing-dots__dot" />
        <span className="typing-dots__dot" />
      </span>
      <span className="loading-turn__text">{PROGRESS_STEPS[stepIndex]}</span>
    </div>
  );
}
