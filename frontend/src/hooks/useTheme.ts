import { useCallback, useEffect, useState } from "react";

export type ResolvedTheme = "light" | "dark";
type StoredTheme = "light" | "dark" | null;

const STORAGE_KEY = "retainguard-color-scheme";

function getSystemScheme(): ResolvedTheme {
  if (typeof window === "undefined" || !window.matchMedia) {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function readStoredTheme(): StoredTheme {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function applySchemeToDocument(stored: StoredTheme) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute("content", stored ?? "light dark");
  }
  if (stored) {
    document.documentElement.setAttribute("data-theme", stored);
  } else {
    document.documentElement.removeAttribute("data-theme");
  }
}

/**
 * Two-state theme toggle following Modern Web Guidance:
 * - Defaults to OS preference (`light dark`).
 * - Toggling switches to the opposite of the currently rendered scheme.
 * - If the target matches OS preference, removes the stored override so the app
 *   follows future OS changes again.
 */
export function useTheme() {
  const [stored, setStored] = useState<StoredTheme>(() => readStoredTheme());
  const [systemScheme, setSystemScheme] = useState<ResolvedTheme>(() => getSystemScheme());

  const resolvedTheme: ResolvedTheme = stored ?? systemScheme;

  useEffect(() => {
    applySchemeToDocument(stored);
  }, [stored]);

  useEffect(() => {
    if (!window.matchMedia) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = (event: MediaQueryListEvent) => {
      setSystemScheme(event.matches ? "dark" : "light");
    };
    media.addEventListener("change", onSystemChange);

    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) {
        setStored(readStoredTheme());
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      media.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const toggleTheme = useCallback(() => {
    const currentRendered: ResolvedTheme = stored ?? getSystemScheme();
    const target: ResolvedTheme = currentRendered === "dark" ? "light" : "dark";
    const currentOs = getSystemScheme();

    const nextStored: StoredTheme = target === currentOs ? null : target;
    setStored(nextStored);
    try {
      if (nextStored === null) {
        window.localStorage.removeItem(STORAGE_KEY);
      } else {
        window.localStorage.setItem(STORAGE_KEY, nextStored);
      }
    } catch {
      /* Persistence blocked; still update active document scheme. */
    }
  }, [stored]);

  return { resolvedTheme, toggleTheme };
}
