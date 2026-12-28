/** A file of the knowledge base, from the Qixi server the page came from. */
import { kbAddress } from "@zhinu/core/kb-address";

/** A knowledge base file. `v` (a mesh's STEP hash, batch 41 m1): its address names it, so the browser may keep it. */
export async function fetchKbFile(path: string, v?: string): Promise<Uint8Array> {
  const res = await fetch(kbAddress(`/kb-file/${path.split("/").map(encodeURIComponent).join("/")}${v ? `?v=${encodeURIComponent(v)}` : ""}`));
  if (!res.ok) throw new Error(`Couldn't load ${path} (${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}
