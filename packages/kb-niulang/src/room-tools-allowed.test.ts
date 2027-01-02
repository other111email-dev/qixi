/** What an agent may do while it answers in a room (Q0572, section 3): a closed list, so a new tool or method is left out until somebody puts it in. */
import { TOOLS } from "@zhinu/agent";
import { ROOM_COMMANDS, ROOM_METHOD_USE, ROOM_TARGETS, ROOM_TOOL_USE, refusedInRoom, takesCell } from "@zhinu/core/room-tools-allowed";
import { niulangAccess, NIULANG_AGENT_TOOLS } from "./session-addon.ts";
import { CELL_PARAMS } from "@zhinu/kb-host";
import { expect, it } from "vitest";
import { METHOD_ACCESS } from "../../server/src/access/methods.ts";

const levelOf = (m: string) => (METHOD_ACCESS as Record<string, string>)[m] ?? niulangAccess(m, {});

it("every tool and method on the list is one there is, and none of them is the owner's", () => {
  const all = new Set([...TOOLS, ...NIULANG_AGENT_TOOLS].map((t) => t.name));
  expect([...ROOM_TOOL_USE.keys()].filter((t) => !all.has(t))).toEqual([]);
  expect([...ROOM_METHOD_USE.keys()].filter((m) => !["viewer", "editor"].includes(levelOf(m) ?? "owner"))).toEqual([]);
  // What only looks asks for no more than looking, but for two that run long.
  expect([...ROOM_METHOD_USE].filter(([m, use]) => use === "look" && levelOf(m) !== "viewer").map(([m]) => m).sort()).toEqual(["kb.problemsFor", "layout.route.plan", "niulang.clash.sweep"]);
});

it("nothing for a person alone, of other rooms, of windows, of files and whole views, of programs, the lab, fab or the network", () => {
  const never = ["proposal.decide", "provenance.verify", "provenance.recordVerdict", "knowledge.node.status", "knowledge.node.restore", "sim.file.approve", "release.rules.set"];
  expect(never.filter((c) => ROOM_COMMANDS.has(c))).toEqual([]);
  expect([...ROOM_METHOD_USE.keys()].filter((m) => /^(access|safety|report|backups|rooms|tasks|chat|ai|view|window|presence|selection|pointer|files|folder|explorer|web|features\.set|prefs\.set|agents|python|voice|code|live|arduino|lab|fab|masks|models3d|jobs|server|session)\b|delete|remove$|decide$|import|export|fab/.test(m) && !["niulang.assembly.remove", "niulang.mate.remove", "niulang.feature.delete"].includes(m))).toEqual([]);
  for (const t of ["delete_files", "clear_schematic", "remove_schematic", "remove_layout", "decide_proposal", "verify_knowledge", "record_verdict", "rooms_write", "rooms_read", "tasks_update", "set_preference", "request_feature", "program_write", "program_load", "set_firmware", "lab_supply_set", "write_fab_files", "create_library", "export_kicad", "niulang_library_add", "niulang_feature_decide"]) expect(ROOM_TOOL_USE.has(t), t).toBe(false);
});

it("dispatch is held to its commands, an add-on's tool to its name, and a file's path is nobody's there", () => {
  expect(refusedInRoom("dispatch", { commands: [{ type: "wire.add" }, { type: "label.add" }] })).toBeUndefined();
  expect(refusedInRoom("dispatch", { commands: { type: "wire.add" } })).toBeUndefined();
  for (const commands of [[{ type: "wire.add" }, { type: "proposal.decide" }], { type: "provenance.verify" }, [], undefined, [null], "wire.add"]) expect(refusedInRoom("dispatch", { commands })).toMatch(/can't do that/);
  expect(refusedInRoom("addons.tool.run", { name: "niulang_pad" })).toBeUndefined();
  expect(refusedInRoom("addons.tool.run", { name: "niulang_export" })).toMatch(/niulang_export/);
  expect(refusedInRoom("niulang.pad", { item: "x", out: "/tmp/x.step" })).toMatch(/with a file/);
  expect([refusedInRoom("files.read", {}), refusedInRoom("something.new", {})].every(Boolean)).toBe(true);
  expect(["dispatch", "niulang.pad", "cell.create", "state.get", "niulang.body.get"].map(takesCell)).toEqual([true, true, true, false, false]);
});

it("every changing method there says what it changes, by a field that names a cell; none that only looks does", () => {
  expect([...ROOM_TARGETS.keys()].sort()).toEqual([...ROOM_METHOD_USE].filter(([, use]) => use === "change").map(([m]) => m).sort());
  const wrong = [...ROOM_TARGETS].flatMap(([m, t]) => (typeof t === "string" ? [] : t.filter((f) => !CELL_PARAMS.get(m)?.includes(f)).map((f) => `${m}: ${f}`)));
  expect(wrong).toEqual([]);
  // Known by its files alone: only Niulang's, whose every write is asked about first.
  expect([...ROOM_TARGETS].filter(([m, t]) => t === "files" && !m.startsWith("niulang."))).toEqual([]);
});

it("taking others' changes along, or a layout's place, is a person's", () => {
  for (const m of ["undo", "redo", "niulang.undo", "niulang.redo"]) {
    expect(refusedInRoom(m, {}), m).toBeUndefined();
    expect(refusedInRoom(m, { anyway: true }), m).toMatch(/can't take that back/);
  }
  expect(refusedInRoom("layout.start", { from: "blank" })).toBeUndefined();
  expect(refusedInRoom("layout.start", { from: "blank", replace: true })).toMatch(/shared room/);
});
