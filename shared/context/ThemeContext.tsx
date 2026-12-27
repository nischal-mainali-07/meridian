"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { deriveDarkGlow, deriveDeepBase, sanitizeHexColor } from "@/shared/utils/security";

export interface MoodTheme {
  accentColor: string;
  glowColor: string;
  deepBase: string;
}

const DEFAULT_THEME: MoodTheme = {
  accentColor: "#eb6a52",
  glowColor: "#6e2920",
  deepBase: "#24100f",
};

const STORAGE_KEY = "meridian-theme-v1";

interface ThemeContextValue {
  theme: MoodTheme;
  setMoodTheme: (
    accentColor: string,
    glowColor?: string,
    options?: { persist?: boolean }
  ) => void;
  restorePersistedTheme: () => void;
  resetMoodTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_THEME,
  setMoodTheme: () => {},
  restorePersistedTheme: () => {},
  resetMoodTheme: () => {},
});

function readStoredTheme(): MoodTheme | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MoodTheme>;
    if (!parsed.accentColor) return null;
    const safeAccent = sanitizeHexColor(parsed.accentColor, DEFAULT_THEME.accentColor);
    return {
      accentColor: safeAccent,
      glowColor: parsed.glowColor
        ? sanitizeHexColor(parsed.glowColor, deriveDarkGlow(safeAccent))
        : deriveDarkGlow(safeAccent),
      deepBase: deriveDeepBase(safeAccent),
    };
  } catch {
    return null;
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<MoodTheme>(DEFAULT_THEME);

  const restorePersistedTheme = useCallback(() => {
    const stored = readStoredTheme();
    if (stored) setTheme(stored);
    else setTheme(DEFAULT_THEME);
  }, []);

  useEffect(() => {
    restorePersistedTheme();
  }, [restorePersistedTheme]);

  const setMoodTheme = useCallback(
    (
      accentColor: string,
      glowColor?: string,
      options?: { persist?: boolean }
    ) => {
      const safeAccent = sanitizeHexColor(accentColor, DEFAULT_THEME.accentColor);
      const next: MoodTheme = {
        accentColor: safeAccent,
        glowColor: glowColor
          ? sanitizeHexColor(glowColor, deriveDarkGlow(safeAccent))
          : deriveDarkGlow(safeAccent),
        deepBase: deriveDeepBase(safeAccent),
      };
      setTheme(next);
      if (options?.persist !== false) {
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore quota errors
        }
      }
    },
    []
  );

  const resetMoodTheme = useCallback(() => {
    setTheme(DEFAULT_THEME);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const value = useMemo(
    () => ({ theme, setMoodTheme, restorePersistedTheme, resetMoodTheme }),
    [theme, setMoodTheme, restorePersistedTheme, resetMoodTheme]
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useMoodTheme() {
  return useContext(ThemeContext);
}
