/** Above this many characters, or with a line this long, a file opens in the plain viewer (D0529; measured in docs/batch-45-reports/V.md). */
export const BIG_FILE = 5_000_000;
export const LONG_LINE = 200_000;

export function tooBig(text: string): boolean {
  if (text.length > BIG_FILE) return true;
  if (text.length <= LONG_LINE) return false;
  for (let at = 0; at < text.length; ) {
    const nl = text.indexOf("\n", at);
    const end = nl < 0 ? text.length : nl;
    if (end - at > LONG_LINE) return true;
    at = end + 1;
  }
  return false;
}
