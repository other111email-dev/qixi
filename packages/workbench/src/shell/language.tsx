/**
 * The interface's language (Qixi Q0560): Auto (the browser's), English or 简体中文, kept on this device as the theme is, one choice
 * for all its knowledge bases and for signing in. The page loads again with it: words are looked up as the code starts.
 */
import { isLanguageChoice, type Language, LANGUAGE_KEY, type LanguageChoice, LANGUAGES, language, languageCookie, languageOf } from "@zhinu/core/words";
import { useState } from "react";
import { Setting } from "../settings/Settings.tsx";

const load = (): LanguageChoice => {
  try {
    const c = localStorage.getItem(LANGUAGE_KEY);
    return isLanguageChoice(c) ? c : "auto";
  } catch {
    return "auto";
  }
};
const browsers = () => languageOf(navigator.languages?.[0] ?? navigator.language);

/** The way out for somebody who can't read this page, offered only where that may be: a page in Chinese, and one in English in a browser that also asks for Chinese. */
export const wayOut = (): Language | undefined => (language() === "zh-CN" ? "en" : navigator.languages?.some((l) => /^zh\b/i.test(l)) ? "zh-CN" : undefined);

/** False where it could not be kept (a private window): then nothing changes. */
export function chooseLanguage(c: LanguageChoice, reload = () => location.reload()): boolean {
  try {
    if (c === "auto") localStorage.removeItem(LANGUAGE_KEY);
    else localStorage.setItem(LANGUAGE_KEY, c);
  } catch {
    return false;
  }
  document.cookie = languageCookie(c);
  if ((c === "auto" ? browsers() : c) !== language()) reload();
  return true;
}

/** An agent's choice (`view.setLocal`): what was set, in words, for the note; the page loads again once that can be read. */
export function applyLanguage(c: LanguageChoice | undefined): string {
  if (!c) return "";
  chooseLanguage(c, () => setTimeout(() => location.reload(), 1500));
  return `the language to ${c === "auto" ? "follow the browser" : LANGUAGES[c]}`;
}

/** Each language is written in itself, so that whoever lands in the wrong one finds the way out. */
export const LANGUAGE_CHOICES: [LanguageChoice, string][] = [["auto", "Auto"], ...(Object.entries(LANGUAGES) as [LanguageChoice, string][])];

export function useLanguageChoice(): [LanguageChoice, (c: LanguageChoice) => void] {
  const [c, set] = useState(load);
  return [c, (x) => chooseLanguage(x) && set(x)];
}

export function LanguageSetting() {
  const [c, set] = useLanguageChoice();
  return (
    <Setting id="language" label="Language (语言)" scope="browser" hint="The page loads again in the other language. What you and others write stays as it is, and so does what the AI answers: ask it in the language you want. The Chinese was made by an AI and no person has checked it yet; tell us what reads wrong with Report a problem.">
      <select value={c} onChange={(e) => set(e.target.value as LanguageChoice)} aria-label="Language">
        {LANGUAGE_CHOICES.map(([v, l]) => <option key={v} value={v}>{v === "auto" ? "Same as the browser" : l}</option>)}
      </select>
    </Setting>
  );
}
