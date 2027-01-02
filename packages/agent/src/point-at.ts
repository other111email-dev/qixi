/** `highlight` with `control` (Qixi Q0127): the person's pages look for a button by its name and ring it; what they found, in words. */
import type { PointAnswer, PointRequest } from "@zhinu/core";
import type { ToolContext } from "./tools.ts";

const list = (names: readonly string[]) => names.map((n) => `"${n}"`).join(", ");

export function pointWords(req: PointRequest, delivered: number, pages: readonly PointAnswer[]): string {
  const asked = `"${req.control}"${req.window ? ` in ${req.window}` : ""}`;
  if (!delivered) return "Your person has no Qixi page open, so nothing is ringed. Ask them to open Qixi in their browser.";
  if (!pages.length) return `Their page didn't answer, so ${asked} may not be ringed. It may be busy or in the background, or from an older Qixi: ask them to look at it, or to load it again.`;
  const on = (p: PointAnswer) => (pages.length > 1 ? ` (${p.app === "niulang" ? "Niulang" : "Qixi"}${p.phone ? " on a phone" : ""})` : "");
  const said = pages.flatMap((p) => {
    if (!p.found) return [];
    const { name, where, covered } = p.found;
    if (covered) return [`"${name}"${where ? ` in ${where}` : ""} is there${on(p)}, but there is no room beside it for the words, so it isn't ringed: tell the person its name.`];
    return [`Ringed "${name}"${where ? ` in ${where}` : ""}${on(p)}.`
      + (p.opened ? ` It was behind something, so ${p.opened} was opened: say so.` : "")
      + (p.others?.length ? ` ${p.others.length === 1 ? "Another" : `${p.others.length} others`} of that name ${p.others.length === 1 ? "is" : "are"} in ${[...new Set(p.others)].join(", ")}: give window to mean ${p.others.length === 1 ? "that one" : "one of those"}.` : "")
      + (p.hidden ? " Their page is in the background now: ask them to look at it." : "")];
  });
  if (said.length && pages.every((p) => !p.found || p.found.covered)) return said.join(" ");
  if (said.length) return `${said.join(" ")} You didn't press it: the person does. Your words stand beside buttons of the bar only; elsewhere it says to read the button first.`;
  const p = pages.find((x) => x.there?.length) ?? pages[0]!;
  return `Nothing is called ${asked}, so nothing is ringed. There is: ${p.there?.length ? list(p.there) : "nothing with a name"}. Open windows: ${p.windows?.length ? list(p.windows) : "none"}.${(p.tabs ?? []).map((t) => ` ${list(t)} are tabs of one window, ${list(t.slice(0, 1))} in front.`).join("")}${p.phone ? ' It is a phone or tablet: other windows are opened from "Windows" at the bottom.' : " A window that isn't open has its button in the bar."}`;
}

export async function pointAt(ctx: ToolContext, req: PointRequest): Promise<string> {
  const r = await ctx.call("view.point", req);
  return pointWords(req, r.delivered, r.pages);
}
