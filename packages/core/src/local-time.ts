/**
 * Dates shown to people in their local time (batch 28 e2): stored times stay UTC ISO strings (`prov.at`, a reason's
 * `at`), and every knowledge answer and panel shows them in the local time zone of the machine that formats them
 * (Ben's note said 2026-12-08 at 20:03 on 2026-12-07 in California, because the UTC day was shown).
 *
 * Portable (D0019): `Date`'s local getters only.
 */

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-07": the local day of an ISO time; a plain date ("2026-12-07") or anything unreadable is returned as it is. */
export function localDay(at: string | undefined): string {
  if (!at) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return at.slice(0, 10);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "2026-12-07 20:03": the local day and minute of an ISO time. */
export function localMinute(at: string | undefined): string {
  if (!at) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return at.slice(0, 16).replace("T", " ");
  return `${localDay(at)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Today's local day ("2026-12-07"), for a default date a person sees (an observation's day). */
export const localToday = (now: Date = new Date()) => localDay(now.toISOString());
