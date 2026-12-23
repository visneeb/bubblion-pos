import { useSyncExternalStore } from "react";

export type ThemeSetting = "light" | "dark" | "system";
const STORAGE_KEY = "theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

function read(): ThemeSetting {
  const v = localStorage.getItem(STORAGE_KEY);
  return v === "light" || v === "dark" ? v : "system";
}

function apply(setting: ThemeSetting): void {
  const dark = setting === "dark" || (setting === "system" && media.matches);
  document.documentElement.classList.toggle("dark", dark);
}

function setTheme(setting: ThemeSetting): void {
  if (setting === "system") localStorage.removeItem(STORAGE_KEY);
  else localStorage.setItem(STORAGE_KEY, setting);
  apply(setting);
  listeners.forEach((l) => l());
}

// Follow OS changes only while the setting is 'system'.
media.addEventListener("change", () => apply(read()));
apply(read());

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useTheme(): {
  theme: ThemeSetting;
  setTheme: (t: ThemeSetting) => void;
} {
  return { theme: useSyncExternalStore(subscribe, read), setTheme };
}
