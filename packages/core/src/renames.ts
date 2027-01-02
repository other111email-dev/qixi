/**
 * Old names of tools, protocol methods and parameters, kept as deprecated aliases (D0472, D0452's words in
 * the names agents call). Until batch 26 `design` meant a cell and `board` the layout view in these names;
 * now they say `cell` and `layout`. `board` stays where it means a physical PCB (place_board, a board
 * sketch, fab). The old names keep working for a release: the session maps an old method to its new one,
 * `runTool` and the MCP bridges map an old tool name or parameter and answer with a note naming the new one.
 *
 * Portable (D0019): no Node.
 */

/** Old protocol method → new (zhinu/v4). The server accepts both from any client. */
export const METHOD_ALIASES: Readonly<Record<string, string>> = {
  "designs.list": "cells.list",
  "design.items": "cell.items",
  "design.pages": "cell.pages",
  "design.create": "cell.create",
  "design.importNetlist": "cell.importNetlist",
  "design.importProject": "cell.importProject",
  "design.importAltium": "cell.importAltium",
  "design.importPads": "cell.importPads",
  "design.importOrcad": "cell.importOrcad",
  "design.exportNetlist": "cell.exportNetlist",
  "design.setLinked": "cell.setLinked",
  "design.reimport": "cell.reimport",
  "design.export": "cell.export",
  "design.open": "cell.open",
  // The layout view's file (an attached board or the KiCad project's .kicad_pcb, D0071): `layout.get` is
  // already the cell's own layout database (D0263), so this one is `layout.file`.
  "board.get": "layout.file",
  "board.fills": "layout.fills",
  "board.step": "layout.step",
  "board.attach": "layout.attach",
};

/** The method to run for a name a client sent: the new name for an old one, else the name itself. */
export const canonicalMethod = (method: string): string => METHOD_ALIASES[method] ?? method;

/** Old agent tool name → new. */
export const TOOL_ALIASES: Readonly<Record<string, string>> = {
  open_design: "open_cell",
  create_design: "create_cell",
  list_designs: "list_cells",
  check_design: "check_cell",
  design_summary: "cell_summary",
  design_history: "cell_history",
  design_items: "cell_items",
  system_items: "system_cells",
  niulang_items: "niulang_cells",
  get_board: "get_layout",
  get_board_layout: "get_layout_parts",
  get_board_sketch: "get_layout_sketch",
  export_board_kicad: "export_layout_kicad",
  set_board_technology: "set_layout_technology",
  update_board_nets: "update_layout_nets",
  remove_board: "remove_layout",
  // BOM & configs (Qixi Q0022, batch 32 g10): the cell's table tools are config tools; the old names for one version.
  cell_table: "cell_configs",
  set_cell_row: "set_config",
  remove_cell_row: "remove_config",
};

/**
 * Old argument names → new, per tool (D0472): only tools that took an old name accept it, so an old name never
 * lands on a tool whose same-named argument means something else (`bind_part`'s `cell` is a library cell, not a
 * `design`). The whole table applies at once when a call uses the old shape (an old name that isn't also a new
 * one), so `niulang_library_add`'s old `{ item: part, cell: name }` becomes `{ cell: part, name }`.
 */
const NIULANG_ITEM = { item: "cell" } as const;
const NIULANG_ITEM_TITLE = { item: "cell", itemTitle: "cellTitle" } as const;
export const ARG_ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  recent_chats: { design: "cell", item: "niulangCell" },
  show_details: { board: "layout" },
  place_board: { item: "cell" },
  // Niulang's tools (kb-niulang's saysCell renames their schema from this table; its commands still take `item`).
  niulang_show: NIULANG_ITEM,
  niulang_pad: NIULANG_ITEM_TITLE,
  niulang_body: NIULANG_ITEM,
  niulang_feature_add: NIULANG_ITEM_TITLE,
  niulang_direct_edit: NIULANG_ITEM,
  niulang_measure: NIULANG_ITEM,
  niulang_measurements: NIULANG_ITEM,
  niulang_params: NIULANG_ITEM,
  niulang_colour: NIULANG_ITEM,
  niulang_tolerance: NIULANG_ITEM,
  niulang_mass: NIULANG_ITEM,
  niulang_make: NIULANG_ITEM,
  niulang_export: NIULANG_ITEM,
  niulang_sheet_flat: NIULANG_ITEM,
  niulang_strength: NIULANG_ITEM,
  niulang_strength_setup: NIULANG_ITEM,
  niulang_strength_run: NIULANG_ITEM,
  niulang_slice: NIULANG_ITEM,
  niulang_motion: NIULANG_ITEM,
  niulang_motion_setup: NIULANG_ITEM,
  niulang_motion_run: NIULANG_ITEM,
  niulang_motion_drive: NIULANG_ITEM,
  niulang_motion_export: NIULANG_ITEM,
  niulang_vibration: NIULANG_ITEM,
  niulang_vibration_setup: NIULANG_ITEM,
  niulang_vibration_run: NIULANG_ITEM,
  niulang_heat: NIULANG_ITEM,
  niulang_heat_setup: NIULANG_ITEM,
  niulang_heat_run: NIULANG_ITEM,
  niulang_assembly_add: NIULANG_ITEM,
  niulang_walkthrough: NIULANG_ITEM,
  niulang_walkthrough_play: NIULANG_ITEM,
  // It already had `cell` (the new library cell's name): that one is `name` now.
  niulang_library_add: { item: "cell", cell: "name" },
  niulang_review: NIULANG_ITEM,
  niulang_drawing: NIULANG_ITEM,
  niulang_draw_read: NIULANG_ITEM,
  niulang_draw_check: NIULANG_ITEM,
  niulang_draw_keep: NIULANG_ITEM,
  niulang_sketch_list: NIULANG_ITEM,
  niulang_sketch_edit: NIULANG_ITEM_TITLE,
};

/** Whether `args` use a tool's old argument names: an old name that isn't also one of its new names. */
export function usesOldArgs(map: Readonly<Record<string, string>>, args: Record<string, unknown>): boolean {
  const now = new Set(Object.values(map));
  return Object.keys(map).some((old) => !now.has(old) && args[old] !== undefined);
}

/** The line a tool called by an old name (`old`) or with old argument names answers with, before its own answer; "" when neither. */
export const renameNote = (old: string | undefined, now: string, renamed: readonly [string, string][]): string =>
  [
    old ? `(Note: ${old} is now called ${now}; the old name still works for now but will go. Use ${now}.)` : "",
    ...renamed.map(([o, n]) => `(Note: the argument ${o} is now called ${n}.)`),
  ].filter(Boolean).join(" ");

/**
 * Arguments of a call to `tool` (its new name) with old argument names renamed (D0472, `ARG_ALIASES`). Returns
 * the same object when nothing changed, and the renames made. A new name the call also gives is kept.
 */
export function renameOldArgs(tool: string, args: unknown): { args: unknown; renamed: [string, string][] } {
  const map = ARG_ALIASES[tool];
  if (!map || !args || typeof args !== "object" || Array.isArray(args)) return { args, renamed: [] };
  const a = args as Record<string, unknown>;
  if (!usesOldArgs(map, a)) return { args, renamed: [] };
  const out: Record<string, unknown> = { ...a };
  const moving = Object.keys(map).filter((old) => a[old] !== undefined);
  for (const old of moving) delete out[old];
  const renamed: [string, string][] = [];
  for (const old of moving) {
    const now: string = map[old]!;
    if (a[now] !== undefined && !(now in map)) { out[old] = a[old]; continue; } // both given: leave it to the tool's check
    out[now] = a[old];
    renamed.push([old, now]);
  }
  return { args: out, renamed };
}

/** The tool to run for a name: the new name for an old one (with `old` set), else the name itself. */
export function resolveToolName(name: string): { name: string; old?: string } {
  const now = TOOL_ALIASES[name];
  return now ? { name: now, old: name } : { name };
}

/** A JSON-RPC message as an MCP transport passes it on (structural, so no SDK import here). */
interface RpcMessage { jsonrpc?: string; id?: string | number; method?: string; params?: unknown; result?: unknown }
/** The part of an MCP transport this wraps. */
export interface AliasableTransport {
  onmessage?: ((message: never, extra?: never) => void) | undefined;
  send(message: never, options?: never): Promise<void>;
}

/**
 * Let an MCP server answer old tool names and parameters (D0472) without listing them: a `tools/call` for
 * an old name is renamed before the server sees it, old argument names too (`ARG_ALIASES`), and its answer
 * starts with a note naming the new tool. Call after `server.connect`
 * (which sets `onmessage`) or before: both work.
 */
export function aliasToolCalls<T extends AliasableTransport>(transport: T): T {
  const notes = new Map<string | number, string>();
  const rewrite = (m: RpcMessage): RpcMessage => {
    if (m.method !== "tools/call" || !m.params || typeof m.params !== "object") return m;
    const p = m.params as { name?: unknown; arguments?: unknown };
    if (typeof p.name !== "string") return m;
    const { name, old } = resolveToolName(p.name);
    const { args, renamed } = renameOldArgs(name, p.arguments);
    if (!old && !renamed.length) return m;
    if (m.id !== undefined) notes.set(m.id, renameNote(old, name, renamed));
    return { ...m, params: { ...p, name, ...(p.arguments !== undefined ? { arguments: args } : {}) } };
  };
  let inner: ((message: never, extra?: never) => void) | undefined = transport.onmessage;
  // Connected already: set as anybody would. The HTTP transport hands it on to another object, which a property of our own
  // on this one never reaches (old names weren't known at /mcp until 2026-12-30).
  if (inner) {
    const was = inner;
    transport.onmessage = (message: never, extra?: never) => was(rewrite(message as RpcMessage) as never, extra);
  } else Object.defineProperty(transport, "onmessage", {
    configurable: true,
    get: () => inner && ((message: never, extra?: never) => inner!(rewrite(message as RpcMessage) as never, extra)),
    set: (f) => { inner = f; },
  });
  const send = transport.send.bind(transport);
  transport.send = ((message: never, options?: never) => {
    const m = message as RpcMessage;
    const note = m.id !== undefined ? notes.get(m.id) : undefined;
    if (note !== undefined && m.result && typeof m.result === "object") {
      notes.delete(m.id!);
      const r = m.result as { content?: { type: string; text?: string }[] };
      if (Array.isArray(r.content)) return send({ ...m, result: { ...r, content: [{ type: "text", text: note }, ...r.content] } } as never, options);
    } else if (note !== undefined) notes.delete(m.id!);
    return send(message, options);
  }) as T["send"];
  return transport;
}

/**
 * Values that said "workspace" for the knowledge base until zhinu/v4 and say "kb" now (D0467 changed them; D0472
 * keeps v1–v3 clients seeing the old value, D0013): masks' `choice`, add-ons' `source`, the parts policy's
 * `source`, a technology's `where`, and in the `tab` / `openFile` events a Settings `section` and a file's `root`.
 * `name` is the method of a result, or "event:<name>" for an event. Returns `data` itself when nothing applies.
 */
export function oldKbWords(name: string, data: unknown): unknown {
  if (!data || typeof data !== "object") return data;
  const d = data as Record<string, unknown>;
  const was = (v: unknown) => (v === "kb" ? "workspace" : v);
  const field = (k: string) => (d[k] === "kb" ? { ...d, [k]: "workspace" } : d);
  const list = (k: string, f: string) =>
    Array.isArray(d[k]) ? { ...d, [k]: (d[k] as Record<string, unknown>[]).map((x) => (x && x[f] === "kb" ? { ...x, [f]: was(x[f]) } : x)) } : d;
  switch (name) {
    case "masks.list": case "masks.set": case "masks.none": return list("masks", "choice");
    case "features.list": case "features.set": case "features.decide": case "event:features":
    case "partsPolicy.get": case "partsPolicy.set": return field("source");
    case "layout.technology.list": return list("technologies", "where");
    case "layout.technology.get": return field("where");
    case "layout.technology.save": case "layout.technology.importKicad": {
      const t = d["technology"] as Record<string, unknown> | undefined;
      return t && t["where"] === "kb" ? { ...d, technology: { ...t, where: "workspace" } } : d;
    }
    case "event:tab": return field("section");
    case "event:openFile": return field("root");
    default: return data;
  }
}
