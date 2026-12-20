export type ThemeMode = "light" | "dark";

export const THEME_STORAGE_KEY = "dishsense.theme";

/**
 * Always defaults strictly to "light" unless the user explicitly persisted "dark".
 */
export function getStoredTheme(): ThemeMode {
  if (typeof localStorage === "undefined") {
    return "light";
  }
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(theme: ThemeMode): void {
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
  }
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage quota / privacy mode errors
    }
  }
}

export function toggleTheme(current: ThemeMode): ThemeMode {
  return current === "light" ? "dark" : "light";
}
