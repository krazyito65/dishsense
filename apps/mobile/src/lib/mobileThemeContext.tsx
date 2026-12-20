import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import {
  DEFAULT_MOBILE_THEME,
  MOBILE_THEME_PALETTES,
  MOBILE_THEME_STORAGE_KEY,
  toggleMobileTheme,
  type MobilePalette,
  type MobileThemeMode,
} from "./mobileTheme";

interface MobileThemeContextValue {
  mode: MobileThemeMode;
  colors: MobilePalette;
  setMode: (next: MobileThemeMode) => void;
  toggle: () => void;
}

const MobileThemeContext = createContext<MobileThemeContextValue>({
  mode: DEFAULT_MOBILE_THEME,
  colors: MOBILE_THEME_PALETTES[DEFAULT_MOBILE_THEME],
  setMode: () => {},
  toggle: () => {},
});

export function MobileThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<MobileThemeMode>(DEFAULT_MOBILE_THEME);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(MOBILE_THEME_STORAGE_KEY)
      .then((raw) => {
        if (!active) return;
        setModeState(raw === "dark" ? "dark" : DEFAULT_MOBILE_THEME);
      })
      .catch(() => {
        // Default strictly to light mode
      });
    return () => {
      active = false;
    };
  }, []);

  const setMode = useCallback((next: MobileThemeMode) => {
    setModeState(next);
    void AsyncStorage.setItem(MOBILE_THEME_STORAGE_KEY, next).catch(() => {});
  }, []);

  const toggle = useCallback(() => {
    setModeState((curr) => {
      const next = toggleMobileTheme(curr);
      void AsyncStorage.setItem(MOBILE_THEME_STORAGE_KEY, next).catch(() => {});
      return next;
    });
  }, []);

  return (
    <MobileThemeContext.Provider
      value={{
        mode,
        colors: MOBILE_THEME_PALETTES[mode],
        setMode,
        toggle,
      }}
    >
      {children}
    </MobileThemeContext.Provider>
  );
}

export function useMobileTheme(): MobileThemeContextValue {
  return useContext(MobileThemeContext);
}
