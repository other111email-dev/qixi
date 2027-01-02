/**
 * What an agent may do with its tools while it answers in a shared room (Qixi Q0572, section 3). A closed list: a tool, a
 * session method or a command that isn't here is refused there, also one that is added later. The server holds every call
 * to it (`refusedInRoom`), the tools are only what the agent is offered.
 *
 * "change": it takes the cell it is about until the answer is there (session.ts). Left out on purpose: whatever is for a
 * person alone (verdicts, proposals, sharing, settings), others' rooms, chats and tasks, windows and selections, deleting
 * files or a whole view, libraries, the lab, fab files, programs and firmware, and all that reaches the network.
 */
import { canonicalMethod } from "./renames.ts";

export type RoomUse = "look" | "change";

const words = (s: string) => s.trim().split(/\s+/);
const table = (look: string, change: string): ReadonlyMap<string, RoomUse> => new Map([...words(look).map((x) => [x, "look"] as const), ...words(change).map((x) => [x, "change"] as const)]);

export const ROOM_TOOL_USE = table(
  `list_cells open_cell cell_items cell_summary get_part get_net check_cell check_readability schematic_drawing_guide get_bom get_knowledge search_parts layout_info
   cell_history list_features sim_files sim_runs sim_model_list find_library_part library_view list_fallbacks search_footprints datasheet_get datasheet_text datasheet_records get_parts_policy kb_about
   get_layout_parts unrouted_nets get_drc_findings get_drc_rules route_rules list_pours
   niulang_cells niulang_why niulang_show niulang_faces niulang_body niulang_measure niulang_mass niulang_params niulang_mates niulang_mate_suggest niulang_mate_hit niulang_clash niulang_library_find niulang_library_uses niulang_routes
   niulang_sketch_list niulang_sketch_get niulang_sketch_solve niulang_fit niulang_across`,
  `create_cell draw_circuit add_net_wires set_field show_texts place_part place_array connect_chain connect add_label edit_label connect_bus draw_bus bus_breakout add_sheet add_page add_sheet_pin add_power mark_powered no_connect
   move_part delete_part delete_objects draw_wire place_library_part undo_my_last add_comment suggest_knowledge add_knowledge make_box
   simulate sweep sim_value sim_file_write sim_models pick_stand_in export_spice
   layout_start place_parts draw_layout_shape layout_undo update_layout_nets place_by_schematic route_track add_route_via autoroute unroute add_pour set_pour remove_pour refill_pours run_drc
   niulang_note niulang_pad niulang_feature_add niulang_feature_edit niulang_feature_suppress niulang_feature_delete niulang_feature_move niulang_rollback niulang_recompute niulang_direct_edit niulang_undo niulang_colour niulang_tolerance
   niulang_mate_propose niulang_mate_add niulang_mate_edit niulang_mate_remove niulang_assembly_create niulang_assembly_add niulang_assembly_place niulang_assembly_mirror niulang_assembly_remove niulang_assembly_shape niulang_library_place
   niulang_sketch_edit niulang_ref_name niulang_ref_rename niulang_clash_sweep niulang_drive`,
);

export const ROOM_METHOD_USE = table(
  // What the link itself asks for, and looking.
  `hello state.get features.list prefs.get addons.tools addons.tool.run
   cells.list cell.items cell.pages cell.outline cell.views cell.find cell.named cell.open cell.symbol cell.table projects.list query.netlist query.resolve query.trace query.history
   kb.cells kb.about kb.pointsHere kb.resolve kb.problemsFor library.search library.get libraries.list libraries.cells libraries.categories libraries.cell libraries.output libraries.find libraries.stack libraries.view
   footprint.search footprint.libraries footprint.get footprint.check parts.get partsPolicy.get datasheet.text datasheet.get datasheet.list datasheet.view datasheet.claims
   sim.status sim.files sim.part sim.setup.get sim.runs.list sim.runs.get sim.model.list sim.model.entries
   layout.file layout.get layout.history layout.technologies layout.technology.list layout.technology.get layout.measure layout.measure.get layout.drc.get layout.drc.rules layout.pour.list layout.route.rules layout.route.plan
   niulang.items.list niulang.projects.list niulang.item.get niulang.assembly.get niulang.open niulang.body.get niulang.body.faces niulang.sketch.list niulang.sketch.get niulang.sketch.solve niulang.measurements.get niulang.mates.get niulang.mate.hit
   niulang.mate.suggest niulang.fit.check niulang.across niulang.clash.check niulang.params.get niulang.tolerance.get niulang.mass.get niulang.library.find niulang.library.uses niulang.intent.about niulang.route.get niulang.route.cables niulang.engine.get niulang.mate.propose niulang.clash.sweep`,
  `cell.create cell.updateParts dispatch undo redo libraries.place sim.netlist sim.circuit sim.run sim.solve
   layout.start layout.edit layout.undo layout.redo layout.syncNets layout.placeBySchematic layout.pour.fill layout.drc.run layout.route.autoroute
   niulang.feature.add niulang.feature.edit niulang.feature.rename niulang.feature.suppress niulang.feature.delete niulang.feature.move niulang.body.rollback niulang.body.recompute niulang.pad niulang.direct niulang.ref.name niulang.ref.rename niulang.sketch.edit
   niulang.params.set niulang.colour.set niulang.tolerance.set niulang.undo niulang.redo niulang.assembly.create niulang.assembly.add niulang.assembly.mirror niulang.assembly.place niulang.assembly.shape niulang.assembly.remove niulang.drive
   niulang.mate.add niulang.mate.edit niulang.mate.remove niulang.library.place niulang.intent.add niulang.measure`,
);

/**
 * What each changing call there changes, for the cell that it takes (session.ts): "new", a cell that isn't there yet; "open", the cell the answer
 * has open; fields, whose first that is given names the cell; "files", known by the files it writes (every `niulang.` call is held to those too,
 * before each is written, whatever the call named). A changing call without a line here isn't made.
 */
export const ROOM_TARGETS: ReadonlyMap<string, "new" | "open" | "files" | readonly string[]> = new Map<string, "new" | "open" | "files" | readonly string[]>([
  ["cell.create", "new"],
  ...words(`cell.updateParts dispatch undo redo libraries.place sim.netlist sim.circuit sim.run sim.solve
    layout.start layout.edit layout.undo layout.redo layout.syncNets layout.placeBySchematic layout.pour.fill layout.drc.run layout.route.autoroute`).map((m) => [m, "open"] as const),
  ...words("feature.add pad params.set colour.set sketch.edit measure").map((m) => [`niulang.${m}`, ["item"]] as const),
  ...words(`assembly.add assembly.mirror assembly.place assembly.shape assembly.remove drive mate.add mate.edit mate.remove library.place`).map((m) => [`niulang.${m}`, ["assembly"]] as const),
  ...words(`feature.edit feature.rename feature.suppress feature.delete feature.move body.rollback body.recompute direct ref.name ref.rename tolerance.set undo redo assembly.create intent.add`).map((m) => [`niulang.${m}`, "files"] as const),
]);

/** The commands `dispatch` may carry there: drawing, words about it, and a simulation's own text. */
export const ROOM_COMMANDS: ReadonlySet<string> = new Set(words(
  `symbol.autoplaceFields symbol.mirror symbol.move symbol.moveField symbol.rotate symbol.setExpanded symbol.setField symbol.showTexts symbol.transform symbol.updateLibrary wire.add label.add label.move label.transform bus.add busEntry.add bus.unfold junction.add junction.remove
   net.setPowered noconnect.toggle object.delete objects.move objects.rotate objects.drag sheet.add sheetPin.add page.add page.paper libraries.place
   comment.add knowledge.add knowledge.node.add knowledge.suggest sim.file.write sim.standins.apply sim.run.record`,
));

const NOT = (what: string) => `An agent that answers in a shared room can't do that (${what}). Its person can, or their agent in their own chat`;

/** Why a call isn't made in a room's answer; undefined: it may be, as far as this list goes. */
export function refusedInRoom(called: string, params: unknown): string | undefined {
  const method = canonicalMethod(called), p = (params ?? {}) as Record<string, unknown>;
  if (!ROOM_METHOD_USE.has(method)) return NOT(method);
  if (method === "addons.tool.run" && !ROOM_TOOL_USE.has(String(p["name"]))) return NOT(String(p["name"]));
  if (method === "dispatch") {
    const all: unknown[] = Array.isArray(p["commands"]) ? p["commands"] : [p["commands"]];
    const not = all.map((c) => String((c as { type?: unknown } | null | undefined)?.type)).filter((t) => !ROOM_COMMANDS.has(t));
    if (not.length || !all.length) return NOT(not[0] ?? method);
  }
  // What others did since goes with it only when a person says so, and a board is replaced by its person.
  if (p["anyway"]) return "Somebody else has worked on it since, and an agent that answers in a shared room can't take that back. Its person can";
  if (method === "layout.start" && p["replace"]) return NOT("replacing a layout that is there");
  // A file of the server's computer, which only an owner could name; and sweeping a cable writes its STEP.
  if (method.startsWith("niulang.") && (p["out"] !== undefined || p["path"] !== undefined)) return NOT(`${method} with a file`);
  if (method === "niulang.route.get" && p["sweep"]) return NOT("sweeping a cable");
  return undefined;
}
/** Whether a call there takes its cell: another answer then can't change it. */
export const takesCell = (called: string): boolean => ROOM_METHOD_USE.get(canonicalMethod(called)) === "change";
