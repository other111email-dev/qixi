/** Words between tags with something among them (Qixi Q0560): the build writes the calls, scripts/words/transform.ts. */
import { createElement, Fragment, type ReactNode } from "react";
import { wordsFor } from "../../core/src/words.ts";

const cut = new Map<string, string[]>();
const isText = (x: unknown) => x === null || x === undefined || typeof x !== "object" && typeof x !== "function";

/** "Delete {0} parts", 3 → "Delete 3 parts"; with an element among them, its pieces. Nothing, true and false draw nothing, as in React. */
export function __x(key: string, ...args: ReactNode[]): ReactNode {
  const p = wordsFor(key);
  let parts = cut.get(p);
  if (!parts) cut.set(p, (parts = p.split(/\{(\d+)\}/)));
  const got = parts.map((s, i) => (i % 2 ? args[Number(s)] : s));
  if (got.every(isText)) return got.map((x) => (x === null || x === undefined || typeof x === "boolean" ? "" : String(x))).join("");
  return createElement(Fragment, null, ...got.filter((x) => x !== ""));
}
