/**
 * The companion add-on's settings (D0131): per person, kept with the person's
 * other preferences (`~/.config/zhinu/prefs.json`, D0035), so the chat can read
 * and change them like any other setting. Nothing about breaks or activity is
 * stored here or anywhere else: only these choices.
 *
 * Portable (D0019): pure data and functions.
 */

export interface CompanionSettings {
  /** Minutes of active use before Zhinü suggests a break: 30–120, or 0 for off. */
  breakEvery: number;
  /** Minutes the break timer runs: 1–30. */
  breakLength: number;
  /** Night hours (local, whole hours 0–23): Zhinü sleeps from `nightFrom` to `nightTo`. Equal hours mean no night. */
  nightFrom: number;
  nightTo: number;
  /** Weather in the scene (local only, never from the network). */
  weather: boolean;
  /** Animation; `prefers-reduced-motion` turns it off whatever this says. */
  animate: boolean;
  /** The scene as the app's background (D0147): behind the panels and in the schematic's empty space. */
  sky: boolean;
  /** She wanders over the app (D0147); off, she stays in her corner and only goes to what Zhinü points at. */
  roam: boolean;
  /** Seasons and day length: "auto" guesses from the time zone's name (nothing is sent), or set it (D0147). */
  hemisphere: "auto" | "north" | "south";
}

export const COMPANION_DEFAULTS: CompanionSettings = { breakEvery: 60, breakLength: 5, nightFrom: 23, nightTo: 6, weather: true, animate: true, sky: true, roam: true, hemisphere: "auto" };

const bad = (why: string): never => {
  throw new Error(`companion.${why}`);
};

const hour = (v: unknown, name: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 23) throw new Error(`companion.${name} is a whole hour, 0–23`);
  return v;
};

/** Settings from a patch over the current ones; refuses values out of range. */
export function checkCompanion(patch: Partial<CompanionSettings>, cur: Partial<CompanionSettings> = {}): CompanionSettings {
  const s = { ...COMPANION_DEFAULTS, ...cur, ...patch };
  if (typeof s.breakEvery !== "number" || !(s.breakEvery === 0 || (s.breakEvery >= 30 && s.breakEvery <= 120))) throw new Error("companion.breakEvery is 30–120 minutes, or 0 for off");
  if (typeof s.breakLength !== "number" || s.breakLength < 1 || s.breakLength > 30) throw new Error("companion.breakLength is 1–30 minutes");
  return {
    breakEvery: Math.round(s.breakEvery),
    breakLength: Math.round(s.breakLength),
    nightFrom: hour(s.nightFrom, "nightFrom"),
    nightTo: hour(s.nightTo, "nightTo"),
    weather: !!s.weather,
    animate: !!s.animate,
    sky: !!s.sky,
    roam: !!s.roam,
    hemisphere: s.hemisphere === "north" || s.hemisphere === "south" ? s.hemisphere : s.hemisphere === "auto" ? "auto" : bad("hemisphere is auto, north or south"),
  };
}
