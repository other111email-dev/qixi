/**
 * Light / dark / follow-the-system theme choice, remembered in this browser (shared by the Qixi
 * tools, Zhinü D0222). `key` is the tool's own storage key, so each remembers its own choice.
 */
import { useEffect, useState } from "react";

export type ThemeChoice = "system" | "light" | "dark";
function load(key: string): ThemeChoice {
  try {
    const v = localStorage.getItem(key);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function useTheme(key = "zhinu.theme"): { choice: ThemeChoice; setChoice(c: ThemeChoice): void; dark: boolean } {
  const [choice, setChoiceState] = useState<ThemeChoice>(() => load(key));
  const q = "(prefers-color-scheme: dark)";
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setSystemDark(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  const dark = choice === "dark" || (choice === "system" && systemDark);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    // A phone's status bar and an installed app's title bar follow the theme chosen here, not only the system's (Q0180).
    const bg = getComputedStyle(document.body).backgroundColor;
    for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.setAttribute("content", bg);
  }, [dark]);
  const setChoice = (c: ThemeChoice) => {
    setChoiceState(c);
    try {
      localStorage.setItem(key, c);
    } catch {
      /* private mode etc.: choice lasts for this visit only */
    }
  };
  return { choice, setChoice, dark };
}
