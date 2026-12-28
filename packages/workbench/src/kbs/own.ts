import { askKbs, kbPage } from "./kbs.ts";

/** One's own private knowledge base: made when it isn't there, then opened. */
export async function makeOwn(): Promise<void> {
  const r = await askKbs({ do: "own" });
  location.assign(kbPage(r.made!));
}
