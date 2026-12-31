/** What a copy inside one server says on its page (Qixi Q0142). */
import { expect, it } from "vitest";
import { withCopyNote, withoutCopyNote } from "./plan.ts";

const HEAD = "---\nid: a\nkind: project\n---\n", squeezed = (s: string) => s.replace(/\n{3,}/g, "\n\n").trimEnd();

it("stands under the title, once, and the page is the same page without it", () => {
  for (const page of [`${HEAD}\n# Lamp\n\nA lamp.\n`, `${HEAD}\n# Lamp\n`, `${HEAD}\nNo title.\n`, "# Lamp\n\nText\n\n## More\n", "Text\n", ""]) {
    const copy = withCopyNote(page, "> A copy of Lamp, from Shared.");
    expect(squeezed(withoutCopyNote(copy)).trimStart(), page).toBe(squeezed(page).trimStart());
    expect(copy.match(/A copy of Lamp/g), page).toHaveLength(1);
    expect(copy.startsWith("---") || !page.startsWith("---"), page).toBe(true);
    // A copy of the copy says both, the last one first.
    const again = withCopyNote(copy, "> A copy of Lamp, from another knowledge base.");
    expect(again.indexOf("another")).toBeLessThan(again.indexOf("from Shared"));
    expect(squeezed(withoutCopyNote(again)).trimStart(), page).toBe(squeezed(page).trimStart());
  }
  expect(withCopyNote(`${HEAD}\n# Lamp\n\nA lamp.\n`, "> x")).toBe(`${HEAD}\n# Lamp\n\n<!-- qixi: a copy -->\n> x\n<!-- qixi: a copy, end -->\n\nA lamp.\n`);
});
