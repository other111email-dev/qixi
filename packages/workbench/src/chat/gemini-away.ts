/** Somebody went to Google's page for a key: a phone may let go of Qixi's page meanwhile, and then the two steps open again by themselves (Q0210). */
const KEY = "qixi.gemini-away", FOR_MS = 60 * 60_000;

export const geminiAway = {
  went(now = Date.now()): void {
    try { localStorage.setItem(KEY, String(now)); } catch { /* then the steps are behind the AI's name */ }
  },
  /** Went there within the hour. */
  out(now = Date.now()): boolean {
    try {
      const at = Number(localStorage.getItem(KEY) ?? NaN);
      return now >= at && now - at < FOR_MS;
    } catch {
      return false;
    }
  },
  done(): void {
    try { localStorage.removeItem(KEY); } catch { /* it ends by itself */ }
  },
};
