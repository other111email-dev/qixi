/**
 * The companion's settings as this package knows them (Zhinü D0131, D0147; moved here in batch 10, D0235).
 * The package's own type, so the companion depends on nothing of Zhinü: Zhinü keeps the same shape in
 * `@zhinu/core` (`companion.ts`, with `checkCompanion` for the server's `prefs.set`), and its wrapper checks
 * the two stay the same (apps/zhinu/web/src/companion/ZhinuCompanion.tsx); `settings.test.ts` checks the
 * defaults agree. Both tools keep them in the person's prefs on the session (`prefs.companion`), so one
 * person has one break timer and one night, whichever tool is open.
 */
export interface CompanionSettings {
  /** Minutes of active use before the companion suggests a break: 30–120, or 0 for off. */
  breakEvery: number;
  /** Minutes the break timer runs: 1–30. */
  breakLength: number;
  /** Night hours (local, whole hours 0–23): asleep from `nightFrom` to `nightTo`. Equal hours mean no night. */
  nightFrom: number;
  nightTo: number;
  /** Weather in the scene (local only, never from the network). */
  weather: boolean;
  /** Animation; `prefers-reduced-motion` turns it off whatever this says. */
  animate: boolean;
  /** The scene as the app's background (D0147, rolled back by D0153; kept as a setting). */
  sky: boolean;
  /** Wanders over the app (D0147); off, stays in a corner and only goes to what the app points at. */
  roam: boolean;
  /** Seasons and day length: "auto" guesses from the time zone's name (nothing is sent), or set it (D0147). */
  hemisphere: "auto" | "north" | "south";
}

export const COMPANION_DEFAULTS: CompanionSettings = { breakEvery: 60, breakLength: 5, nightFrom: 23, nightTo: 6, weather: true, animate: true, sky: true, roam: true, hemisphere: "auto" };
