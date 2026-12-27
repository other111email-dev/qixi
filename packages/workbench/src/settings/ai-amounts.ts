/** A limit as it stands in its box: typed back in, it is the same number. */
export function limitText(n: number | undefined, unit: "$" | "tokens"): string {
  if (n === undefined) return "";
  // Never three decimals: "1.125" could be a thousand, and is refused when typed (parseAiAmount).
  if (unit === "$") return Math.round(n * 100) / 100 === n ? n.toFixed(2) : /\.\d{3}$/.test(String(n)) ? n.toFixed(4) : String(n);
  if (n >= 1e6 && n % 1e4 === 0) return `${n / 1e6}M`;
  if (n >= 1e3 && n % 10 === 0) return `${n / 1e3}k`;
  return String(n);
}
