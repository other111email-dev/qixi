/** Writing in one's own chat (Qixi Q0450): the box begins with the @ of the AI that answers, and without any @ it is a note, which no AI gets. */
/** What to put into the box for the chosen AI, whichever that is. `fill` takes away what stands there, the filled-in @ too. A "/" command needs no AI. */
export const ask = (words: string): string => (words.startsWith("/") ? words : `@my agent ${words}`);
/** An untouched box: empty, or with the @ alone. */
export const EMPTY = /^(@[^@\n]+ )?$/;
/** The same words, whether the @ stands before them or not. */
export const holds = (words: string): RegExp => new RegExp(`^(@[^@\\n]+ )?${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
