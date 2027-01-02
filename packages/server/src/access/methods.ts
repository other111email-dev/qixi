/**
 * What each person may call (Qixi Q0058), for every session method and event: checked in the session's one place that
 * finds a method's handler (`handlerFor`), so messages, agents' tools and add-ons' tools are all held to it.
 *
 * Adding a method: add its line here (the type check fails without it: `satisfies Record<keyof Methods, …>`); a host
 * add-on's methods say theirs in `HostAddon.access`. A method listed nowhere is the owner's only, and
 * methods.test.ts fails until it is listed. When unsure, "owner".
 *
 *   viewer  looks: changes nothing and starts nothing heavy
 *   editor  edits designs and runs simulations
 *   owner   everything: whose AI people use, terminals, Python, the lab, settings, folders and files of the server's disk, the network,
 *           shared libraries and rules, deleting
 *
 * GUARDS: a method that non-owners may call, but not with every parameter (a path on the server's disk).
 * checkEditorParams: what an editor may not write into a design, whichever method carries it.
 */
import { type AccessLevel, AccessRefusal, type Events, includePathOf, type Methods, plainRelativePath, SIM_CIRCUIT_INCLUDE, simFileRisks } from "@zhinu/core";
import { SHARED_CAPTURES } from "@zhinu/lab";
import { scriptsContained } from "../sim/box.ts";

export type MethodAccess = AccessLevel;

export const METHOD_ACCESS = {
  hello: "viewer",
  // About's buttons (batch 43 a3, a4): asking GitHub reaches the network; a report answers with the person's own text, cleaned.
  "about.newer": "owner", "about.report": "viewer",
  // Who may connect.
  "access.me": "viewer", "access.signOut": "viewer", "access.unlink": "viewer", "access.signOutOwn": "viewer", "access.accountMine": "viewer", // their own account; anybody's is the owner's (the handler checks)
  "access.list": "owner", "access.invite": "owner", "access.cancelInvite": "owner", "access.removeDevice": "owner", "access.setLevel": "owner", "access.removePerson": "owner", "access.signOutPerson": "owner", "access.phone": "owner",
  "access.asking": "owner", "access.letIn": "owner", "access.linkAsked": "owner", "access.refuse": "owner", "access.stopAnyone": "owner", "access.bringing": "owner", // who asks to join (Q0110)
  // One's own OK to an AI, whom one blocked, and reports (Q0420): a person's alone, by the handlers.
  "safety.mine": "viewer", "safety.ai.ok": "viewer", "safety.ai.withdraw": "viewer", "safety.block": "viewer", "safety.unblock": "viewer",
  "report.preview": "viewer", "report.send": "viewer", "report.list": "owner", "report.file": "owner", "report.done": "owner", "report.remove": "owner",
  // The server's backups (Q0065): they hold keys and sign-in data. Agents are refused in the handlers.
  "backups.list": "owner", "backups.make": "owner", "backups.download": "owner",

  // Cells.
  "cells.list": "viewer", "cell.items": "viewer", "cell.pages": "viewer", "cell.outline": "viewer", "cell.views": "viewer", "cell.find": "viewer", "kb.cells": "viewer", "cell.symbol": "viewer", "cell.table": "viewer", "cell.configUses": "viewer", "cell.open": "viewer", "projects.list": "viewer",
  "bom.whole": "viewer", "bom.plan": "viewer", "bom.setPlan": "editor", "bom.setLines": "editor", // the whole BOM, its buying file and lines added by hand (Q0115)
  "examples.list": "viewer", "examples.of": "viewer", "examples.newer": "viewer", "real.get": "viewer", "examples.add": "editor",
  // A project's file (Q0063): taking one in is the owner's, since a simulation in it may run commands on this computer. So are chats, and a folder of the server's disk.
  "project.copy.make": "editor", "project.copy.read": "editor", "project.copy.start": "owner", "project.copy.add": "owner", "project.copy.look": "owner", "project.copy.take": "owner", "project.copy.drop": "editor",
  "cell.named": "viewer", // the list of cells says as much
  "cell.create": "editor", "cell.copy": "editor", "cell.updateParts": "editor", "cell.saveSymbol": "editor", "cell.removeSymbol": "editor", "cell.setRow": "editor", "cell.removeRow": "editor", "cell.exportNetlist": "editor", "cell.export": "editor", "cell.exportPdf": "editor",
  "cell.importNetlist": "editor", // its text; a path is the owner's (GUARDS)
  "cell.importProject": "owner", "cell.importAltium": "owner", "cell.importPads": "owner", "cell.importOrcad": "owner", "cell.reimport": "owner", "cell.setLinked": "owner", "cell.move": "owner",
  "features.list": "viewer", "features.set": "owner", "features.decide": "owner",
  "state.get": "viewer", "source.get": "viewer", dispatch: "editor", undo: "editor", redo: "editor",
  "query.netlist": "viewer", "query.resolve": "viewer", "query.trace": "viewer", "query.history": "viewer", "query.undoable": "viewer",

  // Files and folders: the knowledge base's designs (GUARDS), never a folder of the server's disk.
  "files.list": "viewer", "files.read": "viewer", "files.readBytes": "viewer", "files.fabView": "viewer", "files.writePlotView": "editor",
  "files.text": "viewer", "files.write": "editor", // a cell's notes and Verilog; library cells and Verilog are the owner's (code/text-files.ts, D0534)
  "files.reveal": "owner", "files.openInKicad": "owner", "files.openPlaces": "owner", "files.browse": "owner",
  "files.delete": "owner", "files.trash": "owner", "files.restore": "owner", "files.decideDelete": "owner", "layout.remove": "owner", "schematic.remove": "owner",
  "folder.list": "owner", "folder.read": "owner", "folder.readBytes": "owner", "folder.browse": "owner",
  "explorer.roots.get": "owner", "explorer.roots.set": "owner", "explorer.roots.setShared": "owner",
  "web.fetchPdf": "owner",

  // The knowledge base.
  "kb.about": "viewer", "kb.pointsHere": "viewer", "kb.resolve": "viewer", "kb.conflicts": "viewer", "kb.problemsFor": "editor", "kb.check": "editor", "kb.conflicts.resolve": "owner",
  "knowledge.record": "editor", "knowledge.verifyWithModel": "owner",
  "knowledge.wiki": "viewer", "knowledge.talk": "editor", "knowledge.restore": "editor", "knowledge.wikiExport": "editor",
  "kb.ink.get": "viewer", "kb.ink.list": "viewer", "kb.ink.across.list": "viewer", "kb.ink.put": "editor", "kb.ink.remove": "editor", "kb.ink.through": "editor", "kb.ink.across.put": "editor", "kb.ink.across.remove": "editor",
  "kb.whiteboard.list": "viewer", "kb.whiteboard.get": "viewer", "kb.whiteboard.put": "editor", "kb.whiteboard.rename": "editor", "kb.whiteboard.remove": "editor", "kb.keep": "editor",

  // The windows of the person who asks.
  "presence.set": "viewer", "presence.list": "viewer", "selection.get": "viewer",
  "selection.set": "viewer", // each person's own (D0524)
  "people.list": "viewer", "pointer.set": "viewer", "selection.show": "viewer",
  "prefs.get": "viewer", "prefs.set": "viewer",
  "view.show": "viewer", "view.play": "viewer", "view.openTab": "viewer", "view.bom": "viewer", "view.setLocal": "viewer", "view.point": "viewer", "view.pointed": "viewer", "view.openFile": "viewer", "view.explode": "viewer", "view.plot": "viewer", "view.plots": "viewer", "window.target": "viewer",
  "steps.resolve": "viewer", "steps.get": "viewer", "steps.show": "editor", "steps.clear": "editor",
  "plot.windows": "viewer", "plot.names": "viewer", "plot.runFile": "viewer", "plot.why": "viewer",
  "plot.big.open": "viewer", "plot.big.info": "viewer", "plot.big.view": "viewer", "plot.big.close": "viewer", "plot.run.open": "viewer", "plot.run.columns": "viewer",

  // Whose AI people use (ai/host.ts): the owner's list, keys and limits; everyone's own choice and keys. People only, by the handlers.
  "ai.state": "owner", "ai.offered": "owner", "ai.key.save": "owner", "ai.key.remove": "owner", "ai.model.save": "owner", "ai.model.remove": "owner", "ai.model.limits": "owner", "ai.person": "owner", "ai.more": "owner", "ai.off": "owner",
  // The Server page: everyone's use, work and the machine.
  "server.state": "owner", "server.stop": "owner",
  "ai.mine": "viewer", "ai.choose": "viewer", "ai.own.set": "viewer", "ai.own.remove": "viewer", "ai.ask": "viewer",
  // A key for a program of one's own, which has that person's level at most (Q0081).
  "ai.programs": "viewer", "ai.program.add": "viewer", "ai.program.code": "viewer", "ai.program.antigravity": "viewer", "ai.program.end": "viewer",

  // The computer it runs on, AI, voice.
  "session.map": "owner", "jobs.list": "editor", "jobs.cancel": "editor", // a job of their own (GUARDS)
  "voice.status": "viewer", "voice.configure": "owner", "voice.transcribe": "viewer", // Whisper on the server itself; a cloud service is the owner's: the handlers check (Q0520)
  "cloud.consent": "viewer", // for the AI they use themselves (the handler checks which)
  // A chat is its person's own, and its agent may do what they may (Q0079). A viewer's chat reads and explains.
  "chat.status": "viewer", "chat.send": "viewer", "chat.note": "viewer", "chat.attachment": "viewer", "chat.history": "viewer", "chat.now": "viewer", "chat.list": "viewer", "chat.open": "viewer", "chat.rename": "viewer", "chat.delete": "viewer", "chat.stop": "viewer", "chat.permission": "viewer", "chat.agent": "viewer", "chat.reset": "viewer", "chat.windows": "viewer", "chat.recent": "viewer",
  // Shared rooms (Q0122). Words are no design change, so who may only look writes them in General; a thread and files ask for
  // "editor", which the handlers check, since it hangs on the room. Whose agent may do what is checked there too.
  "rooms.list": "viewer", "rooms.read": "viewer", "rooms.write": "viewer", "rooms.remove": "viewer", "rooms.react": "viewer", "rooms.people": "viewer", "rooms.file": "viewer", "rooms.answer": "viewer", "rooms.mine": "viewer", "rooms.news": "viewer", "rooms.hint": "viewer", "rooms.watch": "viewer",
  // A program of one's own, called in one's own chat (Q0490): a person's list and taking back, and the program's answer. The handlers check which.
  "rooms.own.programs": "viewer", "rooms.own.back": "viewer", "rooms.own.picture": "viewer", "rooms.own.answer": "viewer",
  // AIs in a room (Q0220): for whoever may write in it, a person only, their own AIs only. The handlers check all three.
  "rooms.ai.pause": "viewer", "rooms.ai.stop": "viewer",
  "rooms.start": "editor", "rooms.set": "editor", "rooms.delete": "editor",
  // Discord (Q0340): the handler asks for who started the thread, or an owner; how the server is connected is its owner's to see.
  "rooms.discord.me": "viewer", "rooms.discord.isMe": "viewer", "rooms.discord.notMe": "viewer", "rooms.discord.code": "editor", "rooms.discord.unlink": "editor", "rooms.discord.state": "owner",
  // The shared task list (Q0125): who may only look reads it. What a person may do and an agent may not is the handlers' to check.
  "tasks.list": "viewer", "tasks.get": "viewer", "tasks.changes": "viewer", "tasks.here": "viewer", "tasks.forMe": "viewer", "tasks.hint": "viewer",
  "tasks.add": "editor", "tasks.do": "editor", "tasks.mine": "editor", "tasks.next": "editor", "tasks.say": "editor",
  "chat.configure": "owner", "chat.commandUsage": "owner", "agents.always": "owner",
  "addons.tools": "viewer", "addons.tool.run": "viewer", // every call a tool makes is checked again (session.ts, invoke)
  "image.schematic": "owner", "port.original": "owner", "port.compare": "owner", "port.netlist": "viewer",
  "sketch.expand": "editor", "sketch.recognize": "owner", "sketch.image": "owner",
  "python.status": "owner", "python.evaluate": "owner", "python.warm": "owner", "python.fetchPyodide": "owner", "python.install": "owner",

  // Libraries: used by editors, written by the owner.
  "library.search": "viewer", "library.get": "viewer",
  "footprint.search": "viewer", "footprint.libraries": "viewer", "footprint.get": "viewer", "footprint.model": "viewer", "footprint.check": "viewer",
  "libraries.list": "viewer", "libraries.cells": "viewer", "libraries.categories": "viewer", "libraries.cell": "viewer", "libraries.output": "viewer", "libraries.find": "viewer", "libraries.stack": "viewer", "libraries.view": "viewer", "libraries.versions": "viewer",
  "libraries.place": "editor", "libraries.updateParts": "editor", "libraries.reconfigure": "editor", "part.bind": "editor",
  "libraries.create": "owner", "libraries.putCell": "owner", "libraries.decide": "owner", "libraries.addPart": "owner", "libraries.saveSymbol": "owner", "libraries.editCell": "owner", "libraries.link": "owner", "libraries.inferSources": "owner",
  "libraries.shared": "owner", "libraries.getShared": "owner", "libraries.declineShared": "owner", // downloads, and writes a library
  "masks.list": "viewer", "masks.evaluate": "viewer", "masks.unmasked": "viewer", "masks.check": "viewer", "masks.bindBest": "editor",
  "masks.set": "owner", "masks.none": "owner", "masks.put": "owner", "masks.inventory.set": "owner", "masks.inventory.import": "owner", "masks.refresh": "owner",
  "models3d.list": "viewer", "models3d.get": "viewer", "models3d.chosenFor": "viewer", "models3d.cell": "viewer", "models3d.fetchKicad": "owner", "models3d.add": "owner", "models3d.check": "owner", "models3d.choose": "owner", "models3d.place": "owner", "models3d.generate": "owner", "models3d.verify": "owner",
  "parts.search": "owner", "parts.get": "viewer", "parts.remember": "owner", "parts.providers": "owner", "parts.setKey": "owner", "parts.testKey": "owner", "parts.removeKey": "owner", "parts.jlcList.status": "viewer", "parts.jlcList.import": "owner", "parts.jlcList.clear": "owner",
  "partsPolicy.get": "viewer", "partsPolicy.set": "owner",
  "datasheet.text": "viewer", "datasheet.get": "viewer", "datasheet.list": "viewer", "datasheet.derived": "viewer", "datasheet.checks": "viewer", "datasheet.view": "viewer", "datasheet.claims": "viewer", "datasheet.symbol.list": "viewer", "datasheet.footprint.list": "viewer",
  "datasheet.read": "owner", "datasheet.family.propose": "owner", "datasheet.edit": "owner", "datasheet.symbol.propose": "owner", "datasheet.symbol.make": "owner", "datasheet.symbol.decide": "owner", "datasheet.footprint.propose": "owner", "datasheet.footprint.crossCheck": "owner", "datasheet.footprint.decide": "owner", "datasheet.claim.add": "owner", "datasheet.claim.edit": "owner", "datasheet.figure.add": "owner", "datasheet.table.add": "owner", "datasheet.misfit.add": "owner", "datasheet.reading.second": "owner", "datasheet.inventory.set": "owner", "datasheet.issue.raise": "owner", "datasheet.groups.set": "owner", "datasheet.source.add": "owner",

  // The layout.
  "layout.file": "viewer", "layout.fills": "viewer", "layout.step": "viewer", "layout.get": "viewer", "layout.history": "viewer", "layout.technologies": "viewer", "layout.technology.list": "viewer", "layout.technology.get": "viewer", "layout.measure": "viewer", "layout.measure.get": "viewer", "layout.drc.get": "viewer", "layout.drc.rules": "viewer", "layout.fab.get": "viewer", "layout.pour.list": "viewer", "layout.route.rules": "viewer",
  "layout.start": "editor", "layout.setTechnology": "editor", "layout.edit": "editor", "layout.placeBySchematic": "editor", "layout.syncNets": "editor", "layout.placeCells": "editor", "layout.updateCells": "editor", "layout.undo": "editor", "layout.redo": "editor", "layout.autoplace": "editor", "layout.propose": "editor", "layout.decide": "editor", "layout.exportKicad": "editor", "layout.exportStep": "editor", "layout.placement.plan": "editor",
  "layout.measure.keep": "editor", "layout.measure.remove": "editor", "layout.pour.fill": "editor", "layout.teardrops": "editor", "layout.stitch": "editor", "layout.review": "editor", "layout.drc.run": "editor", "layout.drc.waive": "editor", "layout.drc.keepWaiver": "editor", "layout.drc.unwaive": "editor",
  "layout.route.plan": "editor", "layout.route.autoroute": "editor", "layout.route.exportDsn": "editor",
  "layout.route.importSes": "editor", "layout.fab.write": "editor", // a path or folder is the owner's (GUARDS)
  "layout.route.freeroute": "owner", // starts Freerouting, a program of the server's
  "layout.attach": "owner",
  "layout.technology.save": "owner", "layout.technology.importKicad": "owner", "layout.technology.propose": "owner", "layout.technology.decide": "owner", "layout.technology.refresh": "owner", "layout.technology.review": "owner", "layout.technology.update": "owner",
  "fab.jlc": "editor",

  // Simulations. A deck line that reaches the shell or files is refused for non-owners (sim/handlers.ts, dispatch).
  "sim.status": "viewer", "sim.files": "viewer", "sim.part": "viewer", "sim.firmware.serial": "viewer", "sim.setup.get": "viewer", "sim.runs.list": "viewer", "sim.runs.get": "viewer", "sim.runs.changes": "viewer", "sim.runs.asRan": "viewer", "sim.testbench.list": "viewer", "sim.model.list": "viewer", "sim.model.entries": "viewer",
  "sim.firmware.set": "editor", "sim.netlist": "editor", "sim.circuit": "editor", "sim.run": "editor", "sim.solve": "editor", "sim.setup.write": "editor", "sim.setup.edit": "editor", "sim.setup.undo": "editor", "sim.setup.run": "editor", "sim.runs.resume": "editor", "sim.runs.stop": "editor", "sim.runs.reevaluate": "editor", "sim.runs.name": "editor", "sim.testbench.create": "editor",
  // Programs of a cell and their live run (batch 45, core live-run.ts). Building runs a compiler on this computer: the owner's.
  "code.list": "viewer", "code.read": "viewer", "live.state": "viewer", "live.traces": "viewer", "wiring.get": "viewer", "wiring.write": "editor", "wiring.place": "editor",
  "arms.get": "viewer", "arms.of": "viewer", "arms.set": "editor", "sources.get": "viewer", "sources.results": "viewer", "sources.set": "editor",
  "code.write": "editor", "code.breaks": "editor", "live.start": "editor", "live.do": "editor", "live.input": "editor", "live.allow": "editor", "live.detail": "editor",
  "code.build": "owner", "code.load": "owner", // code.load: a program from elsewhere, run by an emulator (D0538)
  // Arduino libraries: from the network into the owner's own folder. Agents are refused in the handlers (D0540).
  "arduino.find": "owner", "arduino.getList": "owner", "arduino.add": "owner",
  // A part's Verilog is a program that runs on this computer (D0527): the owner's, from its file to the yes.
  "sim.verilog.set": "owner", "sim.verilog.check": "owner", "sim.verilog.approve": "owner",
  "sim.runs.restore": "owner", "sim.runs.remove": "owner", "sim.runs.clean": "owner",
  "sim.model.link": "owner", "sim.model.write": "owner", "sim.model.validate": "owner", "sim.model.review": "owner", "sim.model.default": "owner", "sim.model.fit": "owner",

  // Board parasitics (D0535): reading for everyone, working out for editors.
  "parasitics.net": "viewer", "parasitics.list": "viewer", "parasitics.beside": "viewer", "parasitics.run": "editor",
  // Systems, faults, answers.
  "system.items": "viewer", "system.netlist": "viewer", "system.otherEnd": "viewer", "system.upstream": "viewer", "system.trace": "viewer", "system.placeBlock": "editor", "system.updateBlocks": "editor",
  "interconnect.get": "viewer", "interconnect.setCable": "editor", "interconnect.csv": "editor",
  "faults.fmea": "viewer", "faults.library": "viewer", "faults.report": "viewer", "faults.circuit": "viewer", "faults.stale": "viewer", "faults.generate": "editor", "faults.fmeaWrite": "editor", "faults.fmeaReport": "editor", "faults.addRow": "editor", "faults.verify": "editor", "faults.note": "editor",
  "answers.templates": "viewer", "answers.render": "viewer", "answers.log": "viewer", "answers.ask": "editor", "answers.cache": "owner",

  // Boards on a bench: records are the owner's for now, and so is everything that reaches an instrument.
  "unit.get": "viewer", "unit.scan": "owner", "unit.correct": "owner", "unit.clear": "owner", "unit.config.get": "owner", "unit.config.set": "owner", "unit.profile.set": "owner",
  "units.list": "viewer", "units.get": "viewer", "units.asBuilt": "viewer", "units.withRework": "viewer", "units.create": "owner", "units.log": "owner", "units.install": "owner", "units.remove": "owner", "units.applyRework": "owner", "units.scan": "owner", "units.traveler": "owner", "units.config": "owner", "units.photo": "owner",
  "bringup.plan": "viewer", "bringup.run.get": "viewer", "bringup.run.list": "viewer", "bringup.run.start": "owner", "bringup.run.record": "owner", "bringup.run.read": "owner", "bringup.supply": "owner",
  "diagnosis.get": "viewer", "diagnosis.list": "viewer", "diagnosis.start": "owner", "diagnosis.observe": "owner", "diagnosis.observeCapture": "owner", "diagnosis.rank": "owner", "diagnosis.next": "owner", "diagnosis.ruleOut": "owner", "diagnosis.confirm": "owner", "diagnosis.measure": "owner",
  // A scope on somebody's own desk, through their browser (Q0116). Answering, stopping and letting others change it are the sharing connection's alone (the handlers check whose it is):
  // not "editor", so that somebody who may only look from now on can still stop, and answers don't count as written files (Q0059).
  "lab.shared.list": "viewer", "lab.shared.frame": "viewer", "lab.shared.settings": "viewer", "lab.shared.answer": "viewer", "lab.shared.stop": "viewer", "lab.shared.access": "viewer", "lab.shared.people": "viewer",
  "lab.shared.start": "editor", "lab.shared.setup": "editor", "lab.shared.fit": "editor", "lab.shared.capture": "editor",
  "lab.instruments": "owner", "lab.instrument.delete": "owner", "lab.connect": "owner", "lab.disconnect": "owner", "lab.terminal.read": "owner", "lab.terminal.send": "owner", "lab.instrument.save": "owner", "lab.instrument.status": "owner", "lab.identify": "owner", "lab.card": "owner", "lab.read": "owner", "lab.recordReading": "owner", "lab.readings": "owner", "lab.settings": "owner", "lab.setup": "owner", "lab.frame": "owner", "lab.capture": "owner", "lab.pending": "owner", "lab.decide": "owner", "lab.simulate": "owner", "lab.serial.ports": "owner", "lab.console.open": "owner", "lab.console.list": "owner", "lab.console.read": "owner", "lab.console.send": "owner", "lab.console.expect": "owner", "lab.console.allow": "owner", "lab.console.close": "owner", "lab.supply.status": "owner", "lab.supply.set": "owner", "lab.supply.output": "owner", "lab.supply.measure": "owner", "lab.supply.allOff": "owner", "lab.simulate.dut": "owner", "lab.keepScript": "owner",
} as const satisfies Record<keyof Methods, MethodAccess>;

/** Work that can keep a core busy: on a server, one of these at a time for each person who isn't an owner (Limits.longWork). */
export const LONG_WORK: ReadonlySet<string> = new Set<keyof Methods>([
  "layout.route.plan", "layout.route.autoroute", "layout.route.exportDsn", "layout.fab.write", "fab.jlc", "layout.drc.run", "layout.pour.fill", "layout.teardrops", "layout.stitch", "layout.review", "layout.autoplace", "layout.step", "layout.exportKicad", "layout.exportStep",
  "cell.export", "cell.exportPdf", "faults.generate", "faults.fmeaReport", "parasitics.run", "knowledge.wikiExport", "kb.check",
  "project.copy.make", "addons.tool.run", "tasks.changes", "datasheet.read", "models3d.check", "models3d.generate",
]);

/** Changes in the cell that is open (or runs kept with it), by their first words; `NOT_IN_OPEN` are those among them that only read, or write somewhere else. */
const IN_OPEN = /^(dispatch|undo|redo|schematic\.remove|part\.bind|image\.schematic|(sketch|layout|sim|wiring|arms|sources|fab|parasitics|system|interconnect|faults|live|code|masks|models3d|steps|bom|knowledge)\..+|cell\.(updateParts|saveSymbol|removeSymbol|setRow|removeRow|exportNetlist|export|exportPdf|reimport|setLinked)|datasheet\.(symbol|footprint)\..+|libraries\.(place|updateParts|reconfigure|inferSources)|files\.(write|writePlotView|delete))$/;
const NOT_IN_OPEN = /^(layout\.(technology\..+|route\.plan)|sim\.(model\..+|circuit|solve|verilog\.check)|masks\.(put|inventory\..+|refresh))$/;
/** Whether this call changes something in the cell that its connection has open, which it doesn't name (Q0125). What a viewer may call changes none. */
export function changesOpenCell(method: string, params: unknown): boolean {
  if (!IN_OPEN.test(method) || NOT_IN_OPEN.test(method) || (METHOD_ACCESS as Record<string, MethodAccess>)[method] === "viewer") return false;
  const p = (params ?? {}) as Record<string, unknown>, says = (k: string) => typeof p[k] === "string" && p[k] !== "";
  if (/^(bom|steps|knowledge)\.|^cell\.(set|remove)Row$/.test(method)) return !says("cell") && !says("dir");
  if (/^cell\.(updateParts|(save|remove)Symbol)$/.test(method)) return !says("id");
  if (method.startsWith("files.")) return (p["root"] ?? "design") === "design" && !says("cell");
  if (/^masks\.(set|none)$/.test(method)) return (p["scope"] ?? "design") === "design";
  return method !== "sim.netlist" || p["write"] === true;
}

/** Kept in the chats, whatever the person's level: counted as written, and refused on a full disk. */
export const CHAT_WRITES: ReadonlySet<string> = new Set<keyof Methods>(["chat.send", "chat.note", "rooms.own.answer", "rooms.write", "rooms.start", "rooms.set", "rooms.react", "rooms.answer", "rooms.mine", "rooms.discord.code", "rooms.discord.me", "rooms.discord.isMe", "rooms.discord.notMe"]);

/** Who hears each event. One that isn't listed (a host add-on's own) goes to the owner only. */
export const EVENT_ACCESS = {
  opened: "viewer", agentMade: "viewer", rooms: "viewer", tasks: "viewer", buying: "viewer", bomView: "viewer", cellId: "viewer", saveProblem: "viewer", txn: "viewer", presence: "viewer", selection: "viewer", people: "viewer", pointer: "viewer", movedAfterYou: "viewer", orderFollowed: "viewer", files: "viewer", kbChanged: "viewer", kbInk: "viewer", drc: "viewer", prefs: "viewer", view: "viewer", play: "viewer", steps: "viewer", tab: "viewer", local: "viewer", point: "viewer", openFile: "viewer", explode: "viewer", plot: "viewer", board: "viewer", plotBig: "viewer",
  simModels: "viewer", libraries: "viewer", masks: "viewer", units: "viewer", diagnosis: "viewer", faults: "viewer", answers: "viewer", unit: "viewer", features: "viewer", datasheets: "viewer", partsPolicy: "viewer", models3d: "viewer", layout: "viewer", layoutMeasure: "viewer", parasitics: "viewer", deleted: "viewer",
  jobs: "editor",
  labPending: "owner", lab: "owner", labConsole: "owner", labSupply: "owner", labTerminal: "owner", labShared: "viewer", labAsk: "viewer", chat: "viewer", ai: "viewer", sessionMap: "owner", sessionActivity: "owner", featuresPending: "owner", deleteProposals: "owner", code: "viewer", live: "viewer", wiring: "viewer", sources: "viewer", sharedLibrary: "owner", joinAsks: "owner",
} as const satisfies Record<keyof Events, MethodAccess>;

const refuse = (what: string): never => {
  throw new AccessRefusal(`${what} is for the server admin only`);
};

/**
 * A knowledge base path (relative) someone other than the owner may read: a project's or library's files, never the
 * chats, hidden folders or the knowledge base's own records. And what was kept from scopes people shared from their own
 * desks (Q0116): that one folder of the lab's, never the bench's own cards, readings and captures.
 */
export function sharedKbPath(rel: string): boolean {
  const parts = rel.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts[0] === "lab") return parts.length === 4 && parts.slice(0, 3).join("/") === SHARED_CAPTURES && /^[\w-][\w.-]*$/.test(parts[3]!);
  if (!["projects", "libraries", "technologies"].includes(parts[0] ?? "")) return false;
  return !parts.some((p) => p.startsWith(".") || ["chat", "_kb"].includes(p.toLowerCase()));
}

/** What a guard needs from the session. */
export interface GuardContext {
  person: string;
  /** A file by its root and path, relative to the knowledge base with links resolved; undefined: outside it. */
  kbPath(root: string, path: string): string | undefined;
  jobBy(id: string): string | undefined;
  /** Kept by this person for themselves, from a scope that not everybody sees (Q0116). */
  own?(rel: string): boolean;
  /** They own this knowledge base (Q0140). */
  keeps?: boolean;
}

type P = Record<string, unknown>;
const readable = (p: P, c: GuardContext) => {
  const rel = c.kbPath(String(p["root"]), String(p["path"] ?? ""));
  if (rel === undefined || !(sharedKbPath(rel) || c.own?.(rel))) refuse("That file");
};
/** A Plot window's file id: `disk:<root>:<path>`, or (plot.names) a knowledge base path. `folder:` is the server's disk. */
const plotFile = (id: unknown, c: GuardContext) => {
  const m = /^disk:(design|kb|workspace):(.+)$/.exec(String(id));
  const rel = m ? c.kbPath(m[1]!, m[2]!) : /^[a-z]+:/i.test(String(id)) ? undefined : c.kbPath("kb", String(id));
  if (rel === undefined || !(sharedKbPath(rel) || c.own?.(rel))) refuse("That file");
};
const without = (key: string, what: string) => (p: P) => {
  if (p[key] !== undefined) refuse(what);
};

/** For a non-owner's call, before its handler: throws when a parameter reaches further than their level. */
export const GUARDS: Partial<Record<keyof Methods, (params: P, c: GuardContext) => void>> = {
  "files.read": readable,
  "files.readBytes": readable,
  "files.writePlotView": readable,
  "files.text": readable,
  "files.write": readable,
  "files.fabView": (p, c) => readable({ ...p, root: "design" }, c),
  "plot.big.open": (p, c) => plotFile(p["fileId"], c),
  "plot.run.open": (p, c) => plotFile(p["fileId"], c),
  "plot.run.columns": (p, c) => plotFile(p["fileId"], c),
  "plot.why": (p, c) => plotFile(p["fileId"], c),
  "plot.names": (p, c) => plotFile(p["file"], c),
  "cell.importNetlist": without("path", "Reading a file from the server's disk"),
  "project.copy.make": without("folder", "Writing into a folder of the server's disk"),
  "layout.route.importSes": without("path", "Reading a file from the server's disk"),
  "layout.fab.write": without("dir", "Choosing the folder"),
  "cell.views": (p, c) => readable({ root: "kb", path: p["dir"] }, c),
  "sim.run": (p) => checkDeck(p["text"]),
  // A .hex is copied from the knowledge base into the cell: only from where they may read (D0526).
  "sim.firmware.set": (p, c) => {
    if (p["path"] !== undefined) readable({ root: "kb", path: p["path"] }, c);
  },
  "footprint.model": (p, c) => {
    // Only where KiCad's models and the design's own are, never a path of the server's disk.
    const path = String(p["path"]);
    // A shape in a library of the knowledge base, which `models3d.chosenFor` names (0550): as they may read any file there.
    if (/^libraries\/.+\.(step|stp|stpz|wrl)$/i.test(path) && plainRelativePath(path)) return readable({ root: "kb", path }, c);
    // The same of a shared part's version a design was made with (Q0573): what the library held, kept under `_kb`.
    if (/^_kb\/shared-versions\/[^/]+\/\d+\/.+\.(step|stp)$/i.test(path) && plainRelativePath(path) && c.kbPath("kb", path) === path) return;
    if (!/^\$\{(KICAD\d*_3DMODEL_DIR|KISYS3DMOD|KIPRJMOD)\}\//.test(path) || path.split(/[\\/]/).includes("..") || !/\.(step|stp|stpz|wrl)$/i.test(path)) refuse("That 3D model file");
  },
  // Settings → Python names a program of the server's that runs their setup's outputs, and whether it is contained.
  "prefs.set": (p) => {
    const prefs = p["prefs"] as P | undefined;
    if (prefs?.["python"] !== undefined) refuse("Settings → Python");
    if (prefs?.["claudeCodeMode"] !== undefined) refuse("Claude Code's mode");
  },
  "jobs.cancel": (p, c) => {
    const by = c.jobBy(String(p["id"]));
    if (by !== undefined && by !== c.person && !c.keeps) refuse("Stopping someone else's job");
  },
};

/**
 * What an editor writes into a design is later read and run by the owner's Qixi: a simulation deck can reach the shell
 * and any file (D0124), and an included file's lines come back in the run's log. So a non-owner's parameters are
 * refused wherever they are (a command, a proposal's commands, a field, a sheet's text) when they hold:
 *  - a simulation file with a line that reaches outside, or the approval of one;
 *  - a model or include path outside the design's folder.
 * An agent's lines like these wait for a person's approval; an editor's wait for the owner to write them.
 *
 * On a server whose sandbox works (Q0095) a script is let through, marked `copied`: it counts as nobody's here (sim-commands.ts),
 * so away from this server it waits for approval as an agent's does. Who may run it is prepareRun's to say (sim/handlers.ts).
 */
export function checkEditorParams(params: unknown, method?: string): void {
  // Zhinü's generic models and KiCad's own libraries by their variable, else a path below the design's folder.
  const outside = (path: string) => !plainRelativePath(path.replace(/^\$\{(ZHINU_GENERIC|KICAD\d*_SYMBOL_DIR)\}\//, ""));
  const library = (v: unknown) => {
    if (typeof v === "string" && v.trim() && outside(v.trim())) refuse(`A simulation model outside the design's folder (${v})`);
  };
  const walk = (x: unknown, depth: number): void => {
    if (depth > 60) refuse("Something nested this deep");
    if (typeof x === "string") {
      // (Blank space of one line only: over line ends the pattern would start again at every one of them.)
      // ngspice takes these by their first letters and drops carriage returns (includePathOf).
      const text = x.replace(/\r/g, "");
      if (/^[^\S\r\n\u2028\u2029]*\.(inc|lib)/im.test(text))
        for (const line of text.split("\n")) {
          const path = includePathOf(line);
          if (path !== undefined) library(path);
        }
      return;
    }
    if (Array.isArray(x)) return x.forEach((y) => walk(y, depth + 1));
    if (!x || typeof x !== "object") return;
    const o = x as P;
    if (o["type"] === "sim.file.approve") refuse("Approving a simulation's script");
    if (o["type"] === "kicad.reimport") refuse("Importing again from KiCad");
    if (o["type"] === "sim.file.write") {
      const args = o["args"] as P | undefined, text = args?.["text"];
      checkDeck(text);
      if (args && typeof text === "string" && simFileRisks(text).length) args["copied"] = true;
      if (typeof text === "string") return walk({ ...o, type: undefined, args: { ...args, text: besideCircuitLine(text) } }, depth);
    }
    library(o["Sim.Library"]);
    // A field as { name, value } or [name, value]-like arguments (symbol.setField, a symbol's properties).
    if (["name", "field", "key"].some((k) => o[k] === "Sim.Library")) library(o["value"]);
    for (const v of Object.values(o)) walk(v, depth + 1);
  };
  const own = params as P | undefined;
  walk(method === "sim.run" && typeof own?.["text"] === "string" ? { ...own, text: besideCircuitLine(own["text"]) } : params, 0);
}

/** The line every simulation starts from (newSimText): the cell's own circuit, the one file outside the simulation view an editor's deck names. */
const CIRCUIT_LINE = `.include ${SIM_CIRCUIT_INCLUDE}`;
/** Lines that stay in the deck as they are (buildRunDeck): elements, and these. The others become comments or go. */
const STAYS = /^([a-z0-9]|\.(model|subckt|ends|param|func|options?|ic|nodeset|save|meas|measure|print|global)\b)/i;

/**
 * A simulation file's text without that line, for the check above. Only a simulation file or `sim.run`'s text comes
 * here: there the line isn't read from the disk at all, buildRunDeck puts the circuit Qixi made in its place. Written in
 * any other way it stays, and is refused. A `+` line that would go on from the circuit's last line is refused: it would
 * add to a line that was checked without it.
 */
function besideCircuitLine(text: string): string {
  let after = false;
  return text.replace(/\r/g, "").split("\n").map((raw) => {
    const l = raw.trim();
    if (l === CIRCUIT_LINE) return ((after = true), "*");
    if (after && l.startsWith("+")) refuse("A line that goes on from the circuit's own last line (it starts with +)");
    if (STAYS.test(l)) after = false;
    return raw;
  }).join("\n");
}

/** A deck an editor writes or runs: no line that needs approval (sim-files.ts), but for scripts where the sandbox holds them (Q0095). */
export function checkDeck(text: unknown): void {
  const risks = typeof text === "string" ? simFileRisks(text).filter((r) => r.kind !== "script" || !scriptsContained()) : [];
  if (risks.length) refuse(`A simulation that reaches outside its run (${risks.map((r) => `line ${r.line + 1}: ${r.why}`).join("; ")})`);
}
