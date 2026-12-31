/** Models' names for people, from the ids that are kept: "gpt-6-luna" is GPT-6 Luna. What isn't known stays as it is. */
const big = (w: string) => w.split("-").map((x) => (x ? x[0]!.toUpperCase() + x.slice(1) : x)).join(" ");
export function modelWords(id: string): string {
  const gpt = /^gpt-(\d[\w.]*)((?:-[a-z]+)*)$/.exec(id), claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id), gemini = /^gemini-(\d[\d.]*)((?:-[a-z]+)*)$/.exec(id);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${big(gpt[2].slice(1))}` : ""}`;
  if (claude) return `Claude ${big(claude[1]!)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  if (gemini) return `Gemini ${gemini[1]}${gemini[2] ? ` ${big(gemini[2].slice(1))}` : ""}`;
  return id;
}
/** Who wrote an answer, from what the chat keeps of it (`ChatExchange.model`): on a person's own computer also through which program. */
export function writerWords(by: string): string {
  const own = /^([^,]+), (?:model “(.+?)” as |model not reported)/.exec(by);
  if (own) return own[2] ? `${modelWords(own[2])} (${own[1]})` : own[1]!;
  return by === "unknown" ? "AI" : modelWords(by);
}
