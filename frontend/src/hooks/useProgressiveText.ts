import { useCallback, useEffect, useMemo, useRef, useState } from "react";

interface ProgressiveTextResult {
  visibleText: string;
  isRevealing: boolean;
  revealAll: () => void;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Smoothly reveals recommendation text word-by-word using requestAnimationFrame.
 * Respects `prefers-reduced-motion: reduce` with immediate full rendering.
 */
export function useProgressiveText(fullText: string, enabled = true): ProgressiveTextResult {
  const tokens = useMemo(() => {
    if (!fullText) return [];
    return fullText.match(/\S+\s*|\n+/g) ?? [fullText];
  }, [fullText]);

  const shouldSkip = !enabled || prefersReducedMotion();
  const [revealedCount, setRevealedCount] = useState<number>(() =>
    shouldSkip ? tokens.length : 0
  );
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (shouldSkip) {
      setRevealedCount(tokens.length);
      return;
    }

    setRevealedCount(0);
    if (tokens.length === 0) return;

    let current = 0;
    let lastTick = performance.now();
    // Smooth pace: completes a typical 120-word recommendation in ~1.6 seconds.
    const stepMs = Math.max(12, Math.min(26, Math.round(1600 / Math.max(tokens.length, 1))));

    const step = (now: number) => {
      const elapsed = now - lastTick;
      if (elapsed >= stepMs) {
        const advance = Math.max(1, Math.floor(elapsed / stepMs));
        current = Math.min(tokens.length, current + advance);
        lastTick = now;
        setRevealedCount(current);
      }
      if (current < tokens.length) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = window.requestAnimationFrame(step);

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [fullText, tokens, shouldSkip]);

  const revealAll = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setRevealedCount(tokens.length);
  }, [tokens.length]);

  const visibleText =
    revealedCount >= tokens.length ? fullText : tokens.slice(0, revealedCount).join("");
  const isRevealing = revealedCount < tokens.length;

  return { visibleText, isRevealing, revealAll };
}
