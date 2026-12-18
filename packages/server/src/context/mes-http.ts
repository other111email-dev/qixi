/**
 * Adapter (3), MES over HTTP (D0070): a skeleton, **off by default**. It
 * sends a request only when the person has set `mes.enabled` and a URL in
 * unit-context.json; otherwise this code never touches the network (D0009).
 *
 * GET `url` with {id} replaced by the scanned ID (URL-encoded); the JSON
 * answer is mapped into the model by `fields`: model field ← dotted path,
 * e.g. { "unit.product": "item.name", "unit.revision": "item.rev",
 * "productionStep.name": "routing.current", "boards": "children" } (an
 * array of board objects, read like a local file's boards). Header values
 * "env:NAME" are read from the environment, so no token sits in the file.
 *
 * Not tried against a real MES yet: Ben doesn't know which one his site
 * will use. The mapping is the agent's design.
 */
import { type ContextPatch, patchFromJson, type UnitContextConfig } from "@zhinu/core";

type MesConfig = NonNullable<UnitContextConfig["mes"]>;

const at = (obj: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);

export function mesEnabled(cfg: UnitContextConfig["mes"]): cfg is MesConfig {
  return !!cfg?.enabled && /^https?:\/\//.test(cfg.url);
}

/** Map a MES answer into a patch (exported for tests). */
export function mapMes(body: unknown, cfg: MesConfig): ContextPatch {
  const flat: Record<string, unknown> = {};
  let boards: unknown;
  for (const [model, path] of Object.entries(cfg.fields)) {
    const v = at(body, path);
    if (v == null) continue;
    if (model === "boards") boards = v;
    else if (model.startsWith("unit.")) flat[model.slice(5)] = v;
    else if (model === "productionStep.name") flat.step = v;
    else if (model === "productionStep.station") flat.station = v;
    else flat[model] = v;
  }
  return patchFromJson({ ...flat, ...(Array.isArray(boards) ? { boards } : {}) }, { adapter: "mes-http", ref: cfg.url, origin: "imported" }).patch;
}

export async function lookupMes(cfg: MesConfig, id: string): Promise<ContextPatch | null> {
  const url = cfg.url.replace(/\{id\}/g, encodeURIComponent(id));
  const headers: Record<string, string> = { accept: "application/json" };
  for (const [k, v] of Object.entries(cfg.headers)) headers[k] = v.startsWith("env:") ? (process.env[v.slice(4)] ?? "") : v;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(cfg.timeoutMs) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`MES answered ${r.status}`);
  return mapMes(await r.json(), cfg);
}
