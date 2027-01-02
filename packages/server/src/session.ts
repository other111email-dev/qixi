/**
 * Live session: every connected client (the web app, agents through the MCP
 * bridge, scripts) works on an open design, each connection on its own
 * (D0189): connections on the same design share it, two windows on two
 * designs don't switch each other. All changes go through the core Engine
 * (D0004), so each one carries its actor and provenance (D0016).
 *
 * Handlers read the caller's design through `this.engine` / `this.design`,
 * which resolve through the connection the message came on (AsyncLocalStorage).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { homedir, tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, normalize, relative, resolve, sep } from "node:path";
import { execFileSync } from "node:child_process";
import {
  Actor,
  batchTransactions,
  type Capability,
  capabilityOf,
  type ChatConfig,
  connectSession,
  DEFAULT_ROLE,
  lowerRole,
  refusalMessage,
  roleAllows,
  computeNetlist,
  describe,
  Engine,
  type Events,
  type KnownNames,
  type HistoryBatch,
  loadProject,
  kbPathOf,
  kbFileId,
  plotFileWhat,
  designFilePlace,
  SCRATCH_SIM,
  runsOf,
  spiceNodeName,
  parsePlot,
  type PlotData,
  savedSheetFiles,
  saveProject,
  type Host,
  type Methods,
  type DesignBoard,
  type PadGeom,
  type PadLookup,
  type NetlistResult,
  PROTOCOL,
  PROTOCOLS_ACCEPTED,
  canonicalMethod,
  renameNote,
  renameOldArgs,
  oldKbWords,
  oldViewEvent,
  viewShowSections,
  KB_WORD_PROTOCOLS,
  resolveToolName,
  LEAN_PROTOCOLS,
  leanProject,
  shareLibSymbols,
  leanPatches,
  type Presence,
  type PersonHere,
  type PointerAt,
  BASIC_CARD_PROTOCOLS,
  diffObjects,
  summarizeChange,
  markImported,
  type ChatEvent,
  type ChatExchange,
  NOTE_ANSWER,
  type ChatList,
  CHAT_LIST_VERSION,
  type ChatRecent,
  type ChatWindowInfo,
  mergeKicad,
  Project,
  SCHEMA_VERSION,
  type ClientInfo,
  type DeviceKind,
  type SessionFacts,
  safeHost,
  resolveTarget,
  tracePath,
  checkExplodeRequest,
  checkPlotRequest,
  type PlotWindowInfo,
  checkPlotView,
  applyPlotOps,
  checkPlotOps,
  viewFor,
  actorLabel,
  type PlotView,
  plotViewPathFor,
  checkFileRequest,
  checkTabRequest,
  checkLocalSetting,
  checkPoint,
  checkPointAnswer,
  type PointAnswer,
  numberDoubts,
  releaseCheck,
  systemBlocks,
  type SystemNetlist,
  type SystemProblem,
  RELEASE_BLOCKED,
  designParts,
  matchesQuery,
  type PartResult,
  placementProposal,
  describePlacement,
  reviewLayout,
  reviewOverlays,
  describeLayoutReview,
  REVIEW_GROUP,
  designKey,
  refOfSymbol,
  SIM_KEEP_RAW_DEFAULT,
  checkFootprints, compareFootprintPads, footprintPadNumbers, libraryCellId, partNumbersOf, partSymbol, type Prefs, type PythonPrefs, type ShownTo, checkBomView, ROOM_WATCH_PATH, type WholeBom, type Transaction } from "@zhinu/core";
import { compareConnectivity, toSimpleNets, exportNetlist, type Footprint, footprintInfo, importAltium, importKicadSchematic, importOrcad, importPadsLogic, NETLIST_KINDS, netlistCommands, parseFootprint, parseNetlist, parseSymbolLibrary } from "@zhinu/kicad-io";
import { isStepFile } from "@zhinu/kicad-io/board-files";
import { isAbsolute, join } from "node:path";
import { agentGoesTo, agentService } from "./ai/goes-to.ts";
import { AiHost } from "./ai/host.ts";
import { programHandlers } from "./ai/programs.ts";
import { forgetOwnCalls, OwnCalls } from "./own-calls.ts";
import { type SafetyHost, safetyHandlers } from "./safety/host.ts";
import { SafetyStore } from "./safety/store.ts";
import { ConnectHost } from "./connect/host.ts";
import { setupFile } from "./connect/setup-file.ts";
import { connectClaudeFor, connectFor, NO_PICTURES, saidByQixi } from "./connect/offer.ts";
import { ServerPage } from "./server-page.ts";
import { backupFolder, backupsState } from "./backups/folder.ts";
import { answersTold } from "./notices/answer-news.ts";
import type { NoticeSink } from "./notices/notices.ts";
import { type BridgeSide, type RoomsSide, type ShownLink, SIDE_WORDS } from "./discord/side.ts";
import { drew } from "./notices/words.ts";
import { CHAT_OF, ChatHost, type ChatRoute, checkAttachments, readAttachment, saveAttachments, sentTo } from "./chat.ts";
import { AskedStore, askedKey, ENDED, goesOnMs, isAsk, MOST_AWAY, type Turn, Turns } from "./chat-turns.ts";
import { ChatWindowLog, forReading, oneLine, windowHandle, windowsContext } from "./chat-windows.ts";
import { FollowedChats, focusLine, ownLine, placeKey, type Where, whereOf } from "./chat-focus.ts";
import { callOf, refuseNewerKb } from "@zhinu/kb-host";
import { chatFilesOf, NOT_YOUR_CHAT, withoutChats } from "./chat-privacy.ts";
import { firstInRow, notAskedOf, resumeOf, type Row, rowLine } from "./chat-row.ts";
import { appendExchange, appendExchanges, type CellFilter, chatMatches, findChat, isChatId, LEGACY_CHAT_ID, listChats, newChatId, readAll, readChat, readIndex, recapOf, renameChat, shownIn, summaryOf, trashChat } from "./chat-folder.ts";
import { boardsHome, cellBoardOf, cellViewBoardOf, tracked } from "./cell-whiteboards.ts";
import { type DesignRoots, type DesignSource, listDesigns, readDesignFile } from "./designs.ts";
import { addExample, exampleCells, exampleNews, exampleOf, listExamples, shippedHash } from "./examples.ts";
import { type Carrier, carrier } from "./project-copy/between.ts";
import { projectCopyHandlers } from "./project-copy/host.ts";
import { type LibraryHit, SymbolLibraries } from "./library.ts";
import { FootprintLibraries } from "./footprints.ts";
// ELK lays out blocks (PLAN §5.8, §9: elkjs is EPL-2.0 OR GPL-3.0); elk.ts keeps it working after pdfjs read a PDF.
import { newElk } from "./elk.ts";
import { PrefsStore } from "./prefs.ts";
import { CommandUsageStore } from "./command-usage.ts";
import { RolesStore } from "./roles.ts";
import { VoiceHost } from "./voice.ts";
import { ConsentStore, consentNeeded } from "./consent.ts";
import type { Access, Gate, Standing } from "./access/gate.ts";
import type { Limits } from "./access/limits.ts";
import { backupHandlers } from "./backups/download.ts";
import { forgetPerson, forgottenIn, keepForgotten } from "./access/forget.ts";
import { accessHandlers, accessMe } from "./access/handlers.ts";
import { checkNewBrowser, notConfirmed, startsClaudeCode } from "./access/new-browser.ts";
import { changesOpenCell, CHAT_WRITES, checkEditorParams, EVENT_ACCESS, type GuardContext, GUARDS, LONG_WORK, METHOD_ACCESS, sharedKbPath } from "./access/methods.ts";
import { checkKeeper, keeperMay, NOT_WHILE_PAUSED, PAUSED } from "./access/keeper.ts";
import { type Named, personKey, rightsOf, samePerson } from "./access/store.ts";
import { type Asker, cellBy, examplesBy, isMine, cellMadeBy, madeBy, projectBy } from "./whose.ts";
import { describeReading, reviewReading, topCell } from "@zhinu/board";
import { LastMoves, MAX_TEXT, movedInstances, movedSymbols, personBehind, PersonColours, POINTER_MS, pointerAt, Selections, smallEnough } from "./people.ts";
import { memorySocket, type ServerSocket } from "./memory.ts";
import { ModelFiles } from "./model3d.ts";
import { fetchedKicadDirs, modelRecordHandlers, type ModelRecordsHost, recordForFile } from "./model-records.ts";
import { openWhyOfFile, PlotSources } from "./plot-sources.ts";
import { aboutHandlers } from "./about-session.ts";
import { gitUserNameNow } from "./git-user.ts";
import { cellViewDir, writeCellMeta, designDir, insideDir as isInsideDir, isKb, itemDir, listFiles, makeSourceFolder, nameTaken, ownDesignDir, ownDesignsOf, placeOf, readProjectDir, scanWorkspace, setLinked, sourceFolders, type WorkspaceDesign, writeProjectDir } from "./workspace.ts";
import { kbAbout, kbPointsHere } from "./kb.ts";
import { openZhinuKb, resolveDesignDir } from "@zhinu/kb-zhinu";
import { libraryFilePath, viewFolderFindings, type CellEntry, cellOfFiles, cellsOfName, CellTaken, freeCellName, type NewHome, IMPORTED_HASH, cellIdOfEntry, cellIdAt, cellIdNow, cellNames, cellNamesNow, cellFrontMatter, cellOfOldLink, cellToWrite, resolveCell, isInside, relKey, toKey, agentRulesText, cellIdFindings, testbenchFindings, modelNotReportedFindings, drawingsLeftBehindFindings, knowledgeKindFindings, cellIndex, formatCheck, jsonlFindings, listConflicts, listProjects, newItemPath, newLibraryItemPath, cellHomeOf, projectOfDir, recordWrite, resolveConflictInFile, writeNode } from "@zhinu/kb-host";
import { adviceFor, CELL_EXT, cellDirOfPath, cellKeyOf, bareCellPath, cellNameOf, cellOfDesignDir, isKnowledgeFileName, knowledgeFileOf, USED_IN_KIND, usedInProblem, readCellReadme, CHAT_LAYOUT_KB_VERSION, KB_CONFIG_PATH, KB_LOCAL_DIR, PROJECTS_DIR, resolve as kbResolve, shortNodeId, touches, RESERVED_LIBRARY_NAMES } from "@zhinu/kb";
import { KICAD_STOCK_SYMBOL_LIBRARIES } from "./kicad-library-names.ts";
import { orderCommands, reimportCommands } from "./order-follows.ts";
import { findPartFootprint, partFootprintText } from "./part-footprints.ts";
import { exportDesign, footprintText, kicadFootprintLookup, kicadFootprintReader } from "./export.ts";
import type { OtherCells } from "./layout-blocks.ts";
import { LAYOUT_EDIT_CAPABILITIES, LayoutEditor, layoutEditHandlers } from "./layout-edit.ts";
import { DELETE_CAPABILITIES, deleteHandlers } from "./delete-host.ts";
import { openDialogHandlers } from "./open-dialog-host.ts";
import { moveToTrash, restoreTrash, whoOf } from "./trash.ts";
import { type Erased, eraseOld } from "./trash-days.ts";
import { POUR_CAPABILITIES, pourHandlers } from "./pour-host.ts";
import { TOUCHUP_CAPABILITIES, touchupHandlers } from "./touchup-host.ts";
import { poursStale, renamePours } from "./pour-state.ts";
import { keptCopper, parasiticsHandlers } from "./parasitics.ts";
import { layoutMeasureHandlers } from "./layout-measure.ts";
import { routeHandlers } from "./route-host.ts";
import { attachBoard, boardFiles, boardJsonOffThread, boardStepFile, readStep, withFills } from "./board.ts";
import { drawnModel } from "./drawn-model.ts";
import { ensureStepMesh } from "./step-mesh.ts";
import { UnitContextHost } from "./context/index.ts";
import { unitHandlers } from "./context/handlers.ts";
import { partHandlers } from "./parts/handlers.ts";
import { PartSearchHost, type PartSearchOptions } from "./parts/host.ts";
import { builtOtherwise, type CellAsBuilt, fittingsOf, fittingsText, schematicFittings, otherCellsPlaced } from "./fab-fitting.ts";
import { type FabPackageOptions, jlcFolder, withSchematicFields, writeJlcFabPackage } from "./fab-package.ts";
import { simHandlers } from "./sim/handlers.ts";
import { ArduinoLibraries } from "./code/library-add.ts";
import { CodeHost } from "./code/handlers.ts";
import { textHandlers, textHistory } from "./code/text-files.ts";
import { wiringHandlers } from "./code/wiring-host.ts";
import { realFacts } from "./make-real.ts";
import { armsHost } from "./code/arms-host.ts";
import { sourcesHost } from "./code/sources-host.ts";
import { pythonHandlers, requestFor } from "./python/handlers.ts";
import { plotHandlers } from "./plot-host.ts";
import { PythonRunner } from "./python/runner.ts";
import { prepareRuns } from "./sim/files.ts";
import { systemHandlers } from "./system.ts";
import { cellTableHandlers, projectForRow, readTable } from "./cell-table-host.ts";
import { wholeBomHandlers } from "./whole-bom-host.ts";
import { unitsHandlers, writerOf } from "./units.ts";
import { FaultsKept, faultsHandlers } from "./faults.ts";
import { answersHandlers, parseTranslation, TRANSLATE_SYSTEM, translatePrompt } from "./answers.ts";
import { isLink, wikiHandlers } from "./wiki.ts";
import { faultSolver } from "./sim/ngspice.ts";
import { TOOLS, toolJsonSchema, type ToolContext, type ToolDef } from "@zhinu/agent";
import type { HostAddon, HostAddonHandler } from "./host-addon.ts";
import { kbInkHandlers } from "./kb-ink.ts";
import { keepThis } from "./kb-keep.ts";
import { LabHostState } from "./lab.ts";
import { capturesOf, findingsSeen, keptFrom, othersCaptures, SharedLab, unseenBy, withoutOwnCaptures } from "./lab-shared.ts";
import { type RoomsWho, Rooms, type RoomsHost, type RoomWork } from "./rooms/rooms.ts";
import { answerWithTools, roomPrefs } from "./rooms/tool-answer.ts";
import { refusedInRoom, ROOM_TARGETS, takesCell } from "@zhinu/core/room-tools-allowed";
import { say as sayWatch } from "./rooms/watch.ts";
import { servesTheServer } from "./several.ts";
import { keyName, programId, programName } from "./rooms/program-name.ts";
import { forgetIn } from "@zhinu/rooms-core";
import { MembersStore } from "./rooms/members-store.ts";
import { PeopleState, sameWhom, type Whom, whomKey } from "./rooms/store.ts";
import { TaskPeople } from "./tasks/store.ts";
import { chatsLeave, type LeftForGood } from "./leave-for-good.ts";
import { cellLinks, type CellNow, changeIn } from "./tasks/cells.ts";
import { Tasks } from "./tasks/tasks.ts";
import { BigPlots } from "./plot-big.ts";
import { type Naming, openRun, runColumns, runSignals } from "./plot-run.ts";
import { diagnosisHandlers } from "./diagnosis.ts";
import { deviceOf, isAgentBrowser, SessionMapHost } from "./session-map.ts";
import { DEFAULT_CONFIG, type ModelAccess, probeOpenAICompat } from "@zhinu/agent";
import { boardsOf, parseVerdict, quickNetlist, VERIFY_SYSTEM, verifyCandidates, verifyPrompt } from "@zhinu/core";
import { clampStep, fnv1a64, GUIDE_ID, GUIDES, makeReal, REAL_ID, realText, NetlistCache, cellSymbolPins, type CommandCall, JLC_DRAWN_IN_PLACE, notesForExport, notesSummary } from "@zhinu/core";
import { editCellHeadless, writeDerivedFiles } from "./cell-edit.ts";
import { type CellRowsTable, type CellThere, type FileMap, cellFolderName, cellNameKey, filesHash, takenWords, type FeaturesState, kbRootOf, modelRecordLine, pageList, schematicRefs, withoutKbEnv } from "@zhinu/core";
import { UndoRefused, undoNote, shortActor, type UndoReply, agentEditsDefault, agentEditsOf, CLAUDE_CODE_MODE_DEFAULT, isClaudeCodeMode } from "@zhinu/core";
import { looksAtMarks, resolvedMarks, type AiAsk, ROOM_LIMITS, type ToProgram, askedIn, needsAiOk, withoutAsk, type AiMethods, accessAllows, amongOthers, type AccessLevel, AccessRefusal, accessRefusal, parseReading, planReading, READING_PROMPT, runErc, type BlockShape, type Sketch, buildReading, type LibSymbol as CoreLibSymbol, type SymbolPlan } from "@zhinu/core";
import { type DrcEnv, drcRules, keepWaiver, lastDrc, ownLayoutRules, renameDrc, runDesignDrc, unwaive, waiveFinding } from "./drc-host.ts";
import { lastFabFiles, renameFabFiles, writeDesignFabFiles } from "./fab-host.ts";
import { drcLayout } from "./drc-host.ts";
import { hasLayout } from "./layout-store.ts";
import { BLOCK_FIELD, findWhiteboard, pictureSize, type SketchShape, hasBlocks, freeWhiteboardName, blocksToExpand, blockView, drawnDiagrams, mergeVision, parseVisionGraph, sheetSketch, sketchFromDrawing, VISION_PROMPT, type ElkLike, layoutBlocks, expandBlock, featureOffMessage, sheetInstances, type ListedFile, methodAllowed, moduleById, moduleOfMethod, registerAddonModule } from "@zhinu/core";
import { FeaturesHost } from "./features.ts";
import { ExplorerRootsStore, productOf } from "./explorer-roots.ts";
import { datasheetHandlers, projectLibrary } from "./datasheet.ts";
import { compareWithOriginal, listOriginals, lookAtOriginal, type Original, openOriginal, originalPath, readOriginalFile } from "./porting.ts";
import { buildScene } from "@zhinu/render";
import { ensureTechnologies, seedsOnItsOwn, technologiesLine, technologyHandlers, workspaceTechnologies } from "./technology-host.ts";
import { PartLibraries, partLibraryHandlers } from "./part-libraries.ts";
import { SharedLibrary, sharedLibraryHandlers } from "./shared-library/host.ts";
import { type BoardModelsHost, boardModels, boardStep, cellModelOf, type PlacedModel } from "./board-models.ts";
import { cellFootprint } from "./shared-library/versions.ts";
import { partBindHandlers, releaseCells } from "./part-bind.ts";
import { MaskHost, type MaskHostDeps, maskHandlers, MaskStore } from "./masks.ts";
import { DATASHEET_LIB, type FootprintLookup, isPartFootprint, PART_FOOTPRINT_LIB, designItems, itemsText, GENERIC_KICAD_LIB, KICAD_LIBRARY, kicadLibrariesHowTo, mayChangeOverlay, placedPinsOf, strokeOutline } from "@zhinu/core";
import { designItemsHost, viewFoldersOf } from "./design-items.ts";
import { cellPartUpdates, cellPartUses, cellSymbolPath, readCellSymbol, saveCellSymbol } from "./cell-symbol.ts";
import { fabView } from "./fab-view.ts";
import { type JobRunner, jobs as defaultJobs, PersonWork, workFor } from "./jobs.ts";
import { drawingOnDisk, drawingWhole, gitAtWork } from "./drawing-on-disk.ts";
import { watchKb } from "./kb-watch.ts";
import { filterForPart, kindOf, type PartTarget, partTarget } from "@zhinu/core";
import { footprintShape, shapeSummary } from "@zhinu/core";
import { type Anchor, type KbCellInfo, STEP_CARD_RE, type StepEnd, type StepShown } from "@zhinu/core";
import { marksByCell, placesOf, stepMarks } from "./steps-host.ts";
import { boardTrashPaths, exportsDirOf, layoutDirOf } from "./cell-views.ts";
import { schematicPdfs } from "./schematic-pdf.ts";
import { StallWatch } from "./stalls.ts";
import { KbIndexWorker } from "./kb-index-off-thread.ts";

/** A picture put on a whiteboard by the server (D0161) is kept in the whiteboard file as a data URL: at most this many bytes. */
const PICTURE_MAX = 6_000_000;
/** What a window from before chat index v4 is told (Qixi Q0019): its list grouped chats by cell, which they no longer are. */
const OLD_CHAT_CLIENT = "This window's chat list is from an older Qixi: chats no longer belong to a cell (Q0019). Reload the window to see them.";

/** Just right of what's on a whiteboard (top-aligned), or its origin when it's empty. */
function rightOf(shapes: SketchShape[]): { x: number; y: number } {
  const xs: number[] = [], ys: number[] = [];
  for (const s of shapes) {
    if ("box" in s) (xs.push(s.box.x + s.box.w), ys.push(s.box.y));
    else if ("at" in s) (xs.push(s.at.x + ("w" in s ? s.w : 0)), ys.push(s.at.y));
    else if ("points" in s) for (const p of s.points) (xs.push(p.x), ys.push(p.y));
  }
  return xs.length ? { x: Math.max(...xs) + 10, y: Math.min(...ys) } : { x: 0, y: 0 };
}

/** Methods after which the session map may look different (D0078). */
const MAP_CHANGES = new Set(["hello", "chat.configure", "voice.configure", "voice.transcribe", "unit.config.set", "cell.open", "cell.create", "layout.attach", "presence.set", "voice.status", "chat.reset"]);

/** Session methods that change designs without going through dispatch, by capability class (D0069). */
const METHOD_CAPABILITIES: Record<string, Capability> = Object.fromEntries(
  ["cell.create", "cell.copy", "cell.importNetlist", "cell.importProject", "cell.importAltium", "cell.importPads", "cell.importOrcad", "cell.reimport", "cell.setLinked", "cell.setRow", "cell.removeRow", "cell.move"].map((m) => [m, capabilityOf(m)]),
);
METHOD_CAPABILITIES["chat.configure"] = "admin";
METHOD_CAPABILITIES["knowledge.verifyWithModel"] = "review_verify";
// The workspace's shared explorer roots (D0139) are a shared setting.
METHOD_CAPABILITIES["explorer.roots.setShared"] = "admin";
METHOD_CAPABILITIES["voice.configure"] = "admin";
METHOD_CAPABILITIES["image.schematic"] = "edit_design";
// A cell's buying file, and the lines added to its BOM by hand (Q0115).
for (const m of ["bom.setPlan", "bom.setLines"]) METHOD_CAPABILITIES[m] = "edit_design";
// Taking in a project from another Qixi (Q0063).
METHOD_CAPABILITIES["project.copy.take"] = "edit_design";
// Porting (D0509): reading files the person names anywhere on this computer is for those who may edit, like datasheet.read.
METHOD_CAPABILITIES["port.original"] = "edit_design";
METHOD_CAPABILITIES["port.compare"] = "edit_design";
// Attaching a board changes what the design is (D0071).
METHOD_CAPABILITIES["layout.attach"] = "edit_design";
METHOD_CAPABILITIES["layout.placement.plan"] = "edit_design";
for (const m of ["layout.drc.waive", "layout.drc.keepWaiver", "layout.drc.unwaive"]) METHOD_CAPABILITIES[m] = "edit_design";
// Kept measurements (e11, D0495) are markers, not changes to the board.
for (const m of ["layout.measure.keep", "layout.measure.remove"]) METHOD_CAPABILITIES[m] = "annotate";
// Zhinü's own board (D0260): the layout editor's edits change the design.
for (const m of LAYOUT_EDIT_CAPABILITIES) METHOD_CAPABILITIES[m] = "edit_design";
// Deleting and restoring files, removing a board (D0327).
for (const m of DELETE_CAPABILITIES) METHOD_CAPABILITIES[m] = "edit_design";
METHOD_CAPABILITIES["schematic.remove"] = "edit_design";
// A cell's text: notes, programs and Verilog (D0534).
for (const m of ["files.write", "code.write", "sim.verilog.set"]) METHOD_CAPABILITIES[m] = "edit_design";
// Copper pours (D0287): a refill changes the stored fills.
for (const m of [...POUR_CAPABILITIES, ...TOUCHUP_CAPABILITIES]) METHOD_CAPABILITIES[m] = "edit_design";
// Routing: proposals and files in the design's folder (plan and rules only read).
for (const m of ["layout.route.autoroute", "layout.route.exportDsn", "layout.route.importSes", "layout.route.freeroute"]) METHOD_CAPABILITIES[m] = "edit_design";
METHOD_CAPABILITIES["sketch.expand"] = "edit_design";
/** Only me with its person's No to tools there (Qixi Q0572, row 3): what an answer asks before it begins is still told. */
const BEFORE_ANSWER: ReadonlySet<string> = new Set(["prefs.get", "features.list", "addons.tools"]), NO_TOOLS_ALONE = "Your person lets you use no tools in Only me (Your account, Your agents): answer with words";
const aiIdOf = (r: ChatRoute): string => r.key.split(":", 2).join(":");
/** To one of several programs of a person (Q0125) that has opened no cell since it connected. */
const OWN_CELL_FIRST = "Nothing was changed. Several programs of your person are connected, and this one has opened no cell since it connected: open your cell first (open_cell with its id; tasks_read and list_cells say it), then do it again";
/** Agents of others that one person's Your account asks about at once. */
const MOST_WANTED = 20;
/** How long until a person is told again that their agent waits for an OK. Chosen. */
/** Takes a check's marks away once their problem is gone (Qixi's own code, no model). */
const CHECKS: Actor = { kind: "agent", id: "qixi-checks", model: "plain code (electrical rules and readability checks)", provider: "qixi", role: "engineer" };
const MARKS_PAUSE_MS = 1500;
const WANTED_AGAIN_MS = 600_000;
METHOD_CAPABILITIES["sketch.recognize"] = "edit_design";
METHOD_CAPABILITIES["sketch.image"] = "edit_design";
// Unit-context adapters read local files and may call an MES (D0070): configured by an engineer, not from the bench.
METHOD_CAPABILITIES["unit.config.set"] = "admin";
// Distributor keys (D0101) are set up by an engineer.
METHOD_CAPABILITIES["parts.setKey"] = "admin";
METHOD_CAPABILITIES["parts.removeKey"] = "admin";
// The simulation model library (D0122) is shared engineering knowledge: written and judged by engineers and their agents.
for (const m of ["sim.model.write", "sim.model.validate", "sim.model.review", "sim.model.default", "sim.model.fit"]) METHOD_CAPABILITIES[m] = "edit_design";
// Technology files are shared engineering knowledge (D0410): engineers and their agents; decide and review check for a person.
for (const m of ["layout.technology.save", "layout.technology.importKicad", "layout.technology.propose", "layout.technology.decide", "layout.technology.refresh", "layout.technology.review", "layout.technology.update"]) METHOD_CAPABILITIES[m] = "edit_design";
// Datasheet readings are shared knowledge, symbols go into the design's project library (D0135): engineers and their agents.
for (const m of ["models3d.fetchKicad", "models3d.add", "models3d.generate", "models3d.check", "models3d.choose", "models3d.verify", "models3d.place"]) METHOD_CAPABILITIES[m] = "edit_design";
for (const m of ["datasheet.read", "datasheet.edit", "datasheet.family.propose", "datasheet.symbol.propose", "datasheet.symbol.make", "datasheet.symbol.decide", "datasheet.footprint.propose", "datasheet.footprint.crossCheck", "datasheet.footprint.decide", "partsPolicy.set", "datasheet.claim.add", "datasheet.claim.edit", "datasheet.figure.add", "datasheet.table.add", "datasheet.misfit.add", "datasheet.reading.second", "datasheet.inventory.set", "datasheet.issue.raise", "datasheet.groups.set", "datasheet.source.add"]) METHOD_CAPABILITIES[m] = "edit_design";
// Runs write run folders and may add stand-ins (a design edit; the commands check that too); removing and cleaning runs deletes files (D0124).
for (const m of ["sim.runs.remove", "sim.runs.clean"]) METHOD_CAPABILITIES[m] = "edit_design";
METHOD_CAPABILITIES["sim.run"] = "annotate";
METHOD_CAPABILITIES["jobs.cancel"] = "annotate";
// Which add-ons are on is workspace configuration (D0127): engineers decide; an agent's request waits for its person.
METHOD_CAPABILITIES["features.set"] = "admin";
METHOD_CAPABILITIES["features.decide"] = "admin";
// Workspace part libraries (D0207, D0231): engineers and their agents make them and add cells.
for (const m of ["libraries.create", "libraries.putCell", "libraries.addPart", "libraries.saveSymbol", "libraries.decide", "libraries.editCell", "libraries.link", "libraries.getShared", "libraries.declineShared", "cell.saveSymbol", "cell.removeSymbol"]) METHOD_CAPABILITIES[m] = "edit_design";
// Masks (D0389): which are on, inventory counts and the masks themselves are workspace / design files: engineers and their agents.
for (const m of ["masks.set", "masks.none", "masks.put", "masks.inventory.set", "masks.inventory.import", "masks.bindBest", "masks.refresh"]) METHOD_CAPABILITIES[m] = "edit_design";
// Ink and whiteboards in the knowledge base (D0226): marks, like ink on a design.
for (const m of ["kb.ink.put", "kb.ink.remove", "kb.ink.through", "kb.ink.across.put", "kb.ink.across.remove", "kb.whiteboard.put", "kb.whiteboard.rename", "kb.whiteboard.remove", "kb.keep"]) METHOD_CAPABILITIES[m] = "annotate";
// Deciding a merge's conflict (Qixi Q0011) changes a cell's files: engineers and their agents.
METHOD_CAPABILITIES["kb.conflicts.resolve"] = "edit_design";

/** Session methods implemented by an add-on's own handler factory, built only while it is on (D0127). */
type AddonMethod = Extract<keyof Methods, `system.${string}` | `interconnect.${string}` | `faults.${string}` | `parasitics.${string}` | `answers.${string}` | `lab.${string}` | `rooms.${string}` | `tasks.${string}` | `units.${string}` | `bringup.${string}` | `diagnosis.${string}`>;
type CoreMethod = Exclude<keyof Methods, AddonMethod>;

/** The cell's folder that a file is in, as `CellEntry.dir` says it; undefined: in none. */
const cellFolderOf = (file: string): string | undefined => {
  const at = file.replace(/\\/g, "/"), cell = cellDirOfPath(at);
  return cell !== undefined && at.length > cell.length ? cell : undefined;
};
/** The answer in a shared room that a call is for (Q0572): what it began stops writing when the answer is over or its rule is gone, however long it ran. */
const answering = new AsyncLocalStorage<() => void>();
const still = (): void => answering.getStore()?.();
const host: Host = { now: () => new Date().toISOString(), newId: () => randomUUID(), still };

/** A folder someone may open in the explorer (D0072): an existing directory, given as an absolute or ~ path. */
function openableDir(dir: string): string {
  const full = normalize(dir.startsWith("~") ? join(homedir(), dir.slice(1)) : dir);
  if (!full.startsWith("/") && !/^[A-Za-z]:\\/.test(full)) throw new Error("Give the folder as a full path, e.g. ~/Projects/board");
  if (!existsSync(full) || !statSync(full).isDirectory()) throw new Error(`No folder ${dir}`);
  return full;
}

/** A path inside a folder (refuses ../ escapes). */
function insideDir(dir: string, rel: string): string {
  const full = normalize(join(dir, rel));
  if (!isInside(full, dir)) throw new Error(`Not allowed: ${rel}`);
  return full;
}

/**
 * A PDF from the web for the PDF tab (D0088). Only when a person or agent
 * opens one (offline rule, D0009): http/https, at most 50 MB, and it must be
 * a PDF (by its first bytes), so this can't be used to read other pages.
 */
export async function fetchPdf(url: string): Promise<{ base64: string; url: string }> {
  const u = new URL(url);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only http and https addresses can be opened");
  const max = 50 * 1024 * 1024;
  let res: Response;
  try {
    res = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(30_000), headers: { accept: "application/pdf,*/*;q=0.5" } });
  } catch (e) {
    throw new Error(`Couldn't download ${u.host}: ${(e as Error).message}. Are you online?`);
  }
  if (!res.ok) throw new Error(`${u.host} answered ${res.status} ${res.statusText}`);
  if (Number(res.headers.get("content-length") ?? 0) > max) throw new Error("That PDF is larger than 50 MB");
  const reader = res.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const r = await reader?.read();
    if (!r || r.done) break;
    size += r.value.length;
    if (size > max) {
      await reader!.cancel();
      throw new Error("That PDF is larger than 50 MB");
    }
    parts.push(r.value);
  }
  const bytes = Buffer.concat(parts);
  if (bytes.subarray(0, 1024).indexOf("%PDF-") < 0) throw new Error(`${u.host} didn't send a PDF (it may need you to open the page in the browser first)`);
  return { base64: bytes.toString("base64"), url: res.url || u.href };
}

/** How a KiCad board's JSON text starts: the cell's id goes in front of the cached text (D0205). */
const designIdHead = (id: string): string => `{"designId":${JSON.stringify(id)},`;
/** The same text for the cell under its new id (Qixi Q0084). */
const withDesignId = (text: string, from: string, to: string): string => (text.startsWith(designIdHead(from)) ? designIdHead(to) + text.slice(designIdHead(from).length) : text);

/** A result that is JSON text already: sent as it is, not encoded again (D0205, the board). */
class RawJson {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}

/** Who is here and what they say to each other: not for somebody who only looks at the shared one, as everybody on the server may (Q0142). */
const OF_ITS_PEOPLE = new Set(["presence", "people", "pointer", "rooms", "tasks", "labShared"]);
/** What an editor may still call when the disk is full (Q0059): it stops something, or changes no file. */
const STOPS = new Set(["jobs.list", "jobs.cancel", "sim.runs.stop", "selection.set", "live.do"]);
/** A connection too many that never says a word is closed after this: a page says hello at once. */
const OVER_CLOSE_MS = 5000;
/** How long pages have to find a button that an agent points at: they may open a menu or a window for it first. */
const POINT_MS = 4000;
/** To take a ring away they open nothing. */
const CLEAR_MS = 1000;

/** A call that isn't answered after so long waits for something that may never come (a yes). Chosen. */
const CALL_COUNTS_MS = 3600_000;
/** A connected program that asked nothing for so long isn't waited for: as long as /mcp keeps a session (mcp/http.ts). */
const PROGRAM_COUNTS_MS = 4 * 3600_000;

interface Client {
  id: string;
  /** When it connected (ms): a connection newer than a chat's Claude Code can't answer its cards (Qixi Q0015). */
  since: number;
  /** When it last asked for something (ms). */
  called?: number;
  ws: ServerSocket;
  actor?: Actor;
  /** How it connected (session map, D0078). */
  info: { userAgent?: string; inProcess?: boolean };
  /** The person's work its calls belong to (jobs.ts). */
  work?: PersonWork;
  /** Its person was an owner when last looked at (endSignedOut). */
  owned?: boolean;
  /** One connection too many of its person's (Q0059): why it is refused. */
  over?: string;
  /** It answers in a shared room with tools (Q0572): what it may is asked at every call, it opens cells for itself alone, and what it began ends with it. */
  room?: { work: RoomWork; person?: string; signal: AbortSignal };
  /** Who the gate says it is (Q0058). None: in process (the built-in chat, tests), which is the owner's. */
  access?: Access;
  device?: DeviceKind;
  app?: string;
  /** The design this connection opened itself (D0189). */
  designId?: string;
  /** The cell this window was last counted as being on, for who is here (D0524; `syncHere`). */
  here?: string;
  /** Parts picked in this window's layout, for the other people's screens only (D0524, `selection.show`). */
  picked?: string[];
  /** Its pointer as last given to the others, and whether a newer place waits (`pointer.set`). */
  pointer?: { at: PointerAt | null; changed: boolean };
  /** The window it follows (hello `follow`), whose design is its own. */
  follow?: string;
  /** The chat whose own agent it is (`chat:<id>`, chat.ts). */
  ofChat?: string;
  /** The AI on a person's own computer, while it has no place to work in: why, in words for it (`atWork`, Q0250). It then has no cell and changes nothing. */
  nowhere?: string | undefined;
  /** Named its own design (hello `design`): never follows a window. */
  standalone?: boolean;
  /** It speaks zhinu/v3 or later: lean `state.get` and `txn` (no sheets' KiCad text, D0204). */
  lean?: boolean;
  /** It speaks zhinu/v3 or older: results and events say "workspace" where v4 says "kb" (D0472, renames.ts oldKbWords). */
  oldKbWords?: boolean;
  /** It speaks zhinu/v4 or older: its `view` events carry the old Knowledge section for the wiki (Qixi Q0047). */
  oldInfoSections?: boolean;
  /** When it last did something a person would (opened, edited, selected, chatted): an agent with no window to follow picks its person's latest. */
  active: number;
  /**
   * A dock window's own connection inside a page (hello `scoped`, Zhinü D0456): the page's own connection follows the
   * focused window, so this one is never "the window used last" (D0190 rule 3) and its opens don't set `recent`.
   * Otherwise its first design.open, arriving after the person clicked elsewhere, would pull agents onto it.
   */
  scoped?: boolean;
  /** Only on a record of a window (Q0250, `takeOver`): what its app showed then. */
  shows?: { id: string; label: string } | undefined;
  /** The Plot windows this page reported (Zhinü D0505, `plot.windows`), and when. */
  plotWindows?: { list: PlotWindowInfo[]; at: number };
}

/** Said when an open cell's folder isn't there any more. */
/** What was changed while a cell's folder was gone, under `_kb/local/unsaved/`: whose it is, next to it. */
const UNSAVED_JSON = "unsaved.json";
/** Why an open cell isn't saved into its folder now (`apart`). */
type Apart = "gone" | "other" | "waiting" | "taken" | "changed" | "edited";
const APART: Record<Apart, (label: string, dir: string) => string> = {
  gone: (l, d) => `The folder of ${l} (${d}) is gone: it was deleted, moved or renamed outside Qixi`,
  other: (l, d) => `The folder of ${l} (${d}) holds another cell now: it was changed outside Qixi`,
  waiting: (l, d) => `The folder of ${l} (${d}) is back, but without its README`,
  taken: (l, d) => `The folder of ${l} (${d}) is open in another window, as it is there now`,
  changed: (l, d) => `The folder of ${l} (${d}) is back, and its schematic was changed meanwhile`,
  edited: (l, d) => `The files of ${l} (${d}) were changed outside Qixi (a git pull, a sync or another program)`,
};
const whyApart = (od: { apart?: Apart; cellDir?: string; design: { label: string } }) => APART[od.apart ?? "gone"](od.design.label, od.cellDir!);
/** How often, and how many times, a cell changed by another program is looked at before it is read again (Qixi Q0102). */
const REREAD_MS = 250, REREAD_TRIES = 12, GIT_TRIES = 120;
const unsavedOf = (e: Engine): boolean => e.unsaved.some((t) => t.kind !== "import");

/** A cell as `kb.cells` and `cell.find` say it (Qixi Q0084). */
const kbCellInfo = (c: CellEntry, index: CellEntry[]): KbCellInfo => ({ id: cellIdOfEntry(c, index), title: c.title, dir: c.dir, ...(c.name ? { name: c.name } : {}) });

/** One open design and what goes with it, shared by every connection on it (D0189). */
interface OpenDesign {
  design: DesignSource;
  /** Its cell's folder in the knowledge base, once it has one: what its id is read from (Qixi Q0084, `keepIds`). */
  cellDir?: string;
  /** The id its README says, while no other cell says the same: its folder is followed by it when it is moved or renamed outside Qixi. */
  writtenId?: string;
  /** Said once when a KiCad file becomes a cell and another cell has its name (Qixi Q0101). */
  besides?: string;
  /** What its folder's files said when they were last read or saved (`drawingOnDisk`). */
  onDisk?: string;
  /** Why it isn't saved into its folder now; it stays until the folder is this cell's again, with the schematic it had. */
  apart?: Apart;
  /** Its folder was taken away outside Qixi: where its changes are kept meanwhile (absolute). */
  unsavedIn?: string;
  /** Waiting to be read again: another program changed its files (Qixi Q0102). */
  reread?: ReturnType<typeof setTimeout>;
  /** What its files said when they couldn't be read again. */
  unreadable?: string;
  /** Why the last try to save it failed (a full disk, no right to write); its changes are kept apart until one works. */
  failed?: string;
  /** When the last change in its history was made that this server saved: a version without it isn't a later one (Qixi Q0102). */
  savedHere?: string;
  engine: Engine;
  /** The KiCad source text, to show it under "KiCad original". */
  sources: Map<string, string>;
  netCache?: { seq: number; result: NetlistResult };
  /** Each page's connectivity kept between edits (e15, D0487): an edit rebuilds only the pages it touched. */
  netPages?: NetlistCache;
  savedHistory: HistoryBatch[];
  /** Each person's own selection (D0067, D0524), not saved. */
  selections: Selections;
  /** Who moved each part last, on the schematic and on the layout (D0524), not saved. */
  moves: { schematic: LastMoves; layout: LastMoves };
  /** The design's board, imported once (D0071). */
  /**
   * As JSON text, sent to windows as it is (D0205: no parse and re-encode of vme-wren's 41 MB per window); parsed
   * into `value` only when the session itself needs the board (layout review).
   */
  /**
   * `text` is the board without its zone fills (batch-6 B: vme-wren's 11.6 of 41 MB) and `fills` its zones once
   * asked for; `value` the whole board, `lite` the one without fills.
   */
  boardCache?: { designId: string; text: string | null; from?: DesignBoard["from"]; fills?: string; value?: DesignBoard | null; lite?: DesignBoard | null };
  /** The board being loaded (off the main thread, from the file-hash cache when it can, D0205). */
  boardLoading?: Promise<string | null>;
  /** Its fills being loaded (the same way, only when asked for). */
  fillsLoading?: Promise<string>;
  saveTimer?: ReturnType<typeof setTimeout>;
  /** Looks whether a check's marks are still true (settleMarks), and how long it waits. */
  marksTimer?: ReturnType<typeof setTimeout>;
  marksPause?: number;
}

/** Messages that say someone is using a connection (for an agent that follows its person's latest window, D0189). */
// presence.set counts only when what it says changes (in its handler): pages re-send the same selection whenever they
// re-render, and an idle window doing that must not become its person's "window used last" (an agent's design.open
// then switched the wrong window; two-designs.spec in batch 4's full run).
const ACTIVE = new Set(["cell.open", "dispatch", "undo", "redo", "selection.set", "chat.send"]);

/** What the AI on a person's computer hears when it has no place to work in (`atWork`). */
const WORK = {
  over: "Not done: the answer you worked for is over in Qixi, or was stopped. Nothing was changed. End here",
  several: "Not done: your person asked you in two chats at once, in different cells, and Qixi can't tell which of them this is for. Nothing was changed. Say so in your answer, and that they can ask again when the other answer is over",
};
/** What it may not do then, beside all that needs an editor: what a viewer's call does to windows, or says to others. (`chat.send` is refused to every agent.) */
const actsAsViewer = (method: string): boolean => method !== "chat.send" && (ACTIVE.has(method) || NOT_WHILE_PAUSED.has(method) || CHAT_WRITES.has(method) || method === "prefs.set" || /^(view|lab)\./.test(method));

type Handler<M extends keyof Methods> = (params: Methods[M]["params"], client: Client & { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"];

/** Whose preferences: a person's own, or the person an agent acts for. */
function personOf(a: Actor): string {
  if (a.kind === "human") return a.id;
  if (!a.onBehalfOf) throw new Error("This agent doesn't act for a person, so it has no preferences to read or change");
  return a.onBehalfOf;
}

/** A box symbol from its plan, through KiCad's library reader (item 23: the image reader's modules and lettered parts). */
function boxSymbol(plan: SymbolPlan): { symbol: CoreLibSymbol; kicad: string } | undefined {
  try {
    return parseSymbolLibrary(plan.kicad, plan.libId.split(":")[0]!).get(plan.name);
  } catch {
    return undefined;
  }
}

/** Where a window's chats are kept (D0315, D0316). `dir`: the chat folder if it exists yet; `ensure` makes the design's folder. */
interface ChatHome {
  kind: "design" | "item" | "kb";
  id?: string;
  label: string;
  dir?: string;
  ensure(): string;
  /**
   * Which of the folder's chats are this home's (D0468): undefined every one (a folder of one cell's, before
   * kbSchemaVersion 5); null the knowledge base's own; a cell's folder name, that cell's (all in the knowledge base's chat/).
   */
  cell?: CellFilter;
  /** The cell a new chat is filed under, once `ensure` has made its folder (a design not saved yet). */
  ensureCell?(): CellFilter;
}

/** How many times a cell was loaded into an engine in this process: a test hook (batch 30 e4: cell.outline loads none). */
export const designLoads = { count: 0 };

/** For who may edit, and they change nothing: not noted with a task (Q0125). */
const ONLY_READS: ReadonlySet<string> = new Set<keyof Methods>(["port.original", "port.compare"]);
/** The newest modification time and the file count of a folder's files (not recursive); 0 when it isn't there. */
function folderStamp(dir: string, keep: (name: string) => boolean = () => true): string {
  let newest = 0, n = 0;
  try {
    for (const name of readdirSync(dir)) {
      if (!keep(name)) continue;
      try {
        newest = Math.max(newest, statSync(join(dir, name)).mtimeMs);
        n++;
      } catch {
        /* gone meanwhile */
      }
    }
  } catch {
    return "0";
  }
  return `${newest}/${n}`;
}

/** An opened cell's own mark: its change numbers mean something only with it (Qixi Q0210). */
const openings = new WeakMap<Engine, string>();
const openingOf = (e: Engine): string => openings.get(e) ?? (openings.set(e, randomUUID()), openings.get(e)!);

export class Session {
  private clients = new Map<string, Client>();
  private presence = new Map<string, Presence>();
  /** Open designs by id (D0189), each kept while a connection is on it. */
  private opened = new Map<string, OpenDesign>();
  /** Closed cells' saved copies read for the Workspace's tree (`cell.outline`, batch 30 e4, D0500), by id with the files' stamp; the 8 newest. */
  private outlines = new Map<string, { sig: string; project: Project }>();
  /** The design opened last, offered to a new window that names none. */
  private recent?: string;
  /** The connection (or a pinned design) the running handler works for. */
  private context = new AsyncLocalStorage<Client | { pinned: OpenDesign }>();
  private roots: DesignRoots;
  private chat: ChatHost;
  private ai: AiHost;
  private libraries = new SymbolLibraries();
  /** Zhinü's part libraries: the generic one and the workspace's libraries/ folders (D0206, D0207). */
  private partLibraries = new PartLibraries(() => this.workspace);
  /** The folder of an open cell in the knowledge base (relative); undefined: it isn't in it (a KiCad demo). */
  private bomCellDir(id: string): string | undefined {
    const dir = this.workspace && designDir(this.workspace, id);
    return dir ? cellOfDesignDir(relKey(this.workspace!, dir)) : undefined;
  }
  /** Getting the shared parts library (Qixi Q0057): a person's click, never by itself. */
  private sharedLibrary = new SharedLibrary({
    kb: () => this.workspace,
    now: () => new Date().toISOString(),
    changed: (library) => (this.partLibraries.forget(library), this.broadcast("libraries", { library })),
    state: (state) => this.broadcast("sharedLibrary", state),
  });
  /**
   * Called with a knowledge base file's absolute path after the session changed it on disk outside a cell's own
   * save (a merge conflict decided, Qixi Q0011): a store holding that file (F1 schematic, F2 layout, F3 3D) reloads.
   */
  readonly kbFileListeners: ((path: string) => void)[] = [];
  /**
   * F1 (D0482): a schematic.jsonl the session rewrote (a merge conflict decided) reloads the cell holding it: the open
   * design is put away unsaved (the file is newer) and each connection on it opens it again from disk.
   */
  private reloadSchematic = (abs: string) => {
    // The cell's knowledge.jsonl too (F4, e19; the cell's own since kbSchemaVersion 19, Q0037): facts, groups, walkthroughs and other nodes.
    // Its files by kind since kbSchemaVersion 20 (Qixi Q0042).
    if (!this.workspace || (basename(abs) !== "schematic.jsonl" && !isKnowledgeFileName(basename(abs)))) return;
    for (const [id, od] of [...this.opened]) {
      const dir = designDir(this.workspace, id);
      if (!dir || (resolve(join(dir, "schematic.jsonl")) !== resolve(abs) && resolve(dirname(placeOf(dir, "knowledge/knowledge.jsonl"))) !== resolve(dirname(abs)))) continue; // the cell's knowledge (Q0037)
      const clients = this.on(id);
      clearTimeout(od.saveTimer);
      od.engine.markSaved();
      this.opened.delete(id);
      for (const c of clients) void Promise.resolve(this.handlers["cell.open"]({ id }, c as Client & { actor: Actor })).then(() => this.send(c, { event: "opened", data: { designId: id } }), () => undefined);
    }
  };
  /**
   * The open cells in these folders (relative to the knowledge base), saved already, put away: their files are about to
   * be replaced (Q0063). What it gives opens them again, from disk, for everyone who had them open.
   */
  private putAway(dirs: string[]): () => void {
    const again: (() => void)[] = [];
    for (const [id, od] of [...this.opened]) {
      const dir = this.workspace && designDir(this.workspace, id);
      if (!dir || !dirs.some((d) => isInside(dir, join(this.workspace!, d)))) continue;
      const clients = this.on(id);
      // The caller has saved; whatever came since is kept with the files that go to the trash.
      if (!this.flushOne(od)) throw new Error(this.saveNote(od));
      clearTimeout(od.saveTimer);
      od.engine.markSaved();
      this.opened.delete(id);
      this.layoutEd.forget(id);
      again.push(() => {
        for (const c of clients) void Promise.resolve(this.handlers["cell.open"]({ id }, c as Client & { actor: Actor })).then(() => this.send(c, { event: "opened", data: { designId: id } }), () => undefined);
      });
    }
    return () => again.forEach((f) => f());
  }
  /** What a project coming in or going out needs of the session (Q0063, Q0118). */
  private copying = {
    kb: () => (this.workspace && isKb(this.workspace) ? this.workspace : undefined),
    flush: () => this.flush(),
    putAway: (dirs: string[]) => this.putAway(dirs),
    changed: (paths: string[], libraries: string[]) => {
      this.broadcast("kbChanged", { paths, items: { created: paths, removed: [] } });
      for (const library of libraries) {
        this.partLibraries.forget(library);
        this.broadcast("libraries", { library });
      }
      for (const id of new Set([...this.opened.keys()])) this.toDesign(id, "files", { designId: id });
    },
  };
  /**
   * Somebody's account is deleted (Q0400): what is kept here for them alone goes for good. For the front process alone, as `carrier`: no session
   * method leads here. Throws when it couldn't; asked again, it does what is left.
   */
  leaveForGood(who: LeftForGood): void {
    this.endSignedOut();
    // An answer that is just ending would write itself into the chat afterwards.
    if (this.turns.running().some((t) => samePerson(t.person, who.name))) throw new Error("An answer of theirs is just ending");
    const named = (person: string) => samePerson(person, who.name);
    for (const k of [...this.lastOf.keys()]) if (named(k)) this.lastOf.delete(k);
    // The keys first.
    this.ai.erase(who);
    if (this.workspace) chatsLeave(this.workspace, who);
    this.chat.forget(who);
    this.askedStore.forget(who);
    this.chatFollowed.forget(named);
    this.consent.forget(who);
    this.unit.forget(named);
    this.explorerRoots.forget(named);
    const rooms = join(this.settingsDir, "rooms");
    for (const w of [{ name: who.name, person: who.id }, ...(who.before || who.all ? [{ name: who.name }] : [])]) {
      new PeopleState(join(rooms, "people.json")).forget(w);
      new TaskPeople(join(rooms, "tasks.json")).forget(w);
      forgetOwnCalls(join(rooms, "own-calls.json"), w);
      if (this.rooms) this.rooms.forget(w);
      else forgetIn(new MembersStore(this.settingsDir), { id: whomKey(w), name: w.name });
    }
    this.prefs.erase(named);
  }
  /**
   * What was deleted 30 days ago goes for good (Q0590). For the front process alone, as `leaveForGood`. Refused where others are or were, whatever it was asked.
   */
  async eraseTrash(now: Date): Promise<Erased> {
    if (!this.gate?.isPrivate()) throw new Error("Only in a private knowledge base is anything erased by time");
    if (!this.workspace || !isKb(this.workspace)) return { erased: 0 };
    this.flush();
    const r = await eraseOld(this.workspace, now);
    if (r.erased) this.broadcast("deleted", { paths: [], designs: [], restored: false, by: "Qixi" });
    return r;
  }
  /**
   * A project to and from another knowledge base of this server (Q0118). For the front process alone, which has asked who
   * may: no session method leads here.
   */
  carrier(): Carrier {
    const files = (p: Methods["files.delete"]["params"], actor: Actor) => this.handlers["files.delete"](p, { actor } as Client & { actor: Actor }) as Promise<Methods["files.delete"]["result"]>;
    const counted = (person: string) => (this.gate?.store.people().find((p) => p.name === person)?.level === "owner" ? undefined : this.limits);
    return carrier({
      ...this.copying,
      report: async (paths, actor) => (await files({ paths }, actor)).report,
      trash: async (paths, actor, why) => void (await files({ paths, why, confirm: true, name: paths[0]!.split("/").pop()! }, actor)),
      full: (person) => counted(person)?.full(person),
      wrote: (person, bytes) => counted(person)?.wrote(person, bytes),
    });
  }
  /** The assemblies the open cell's servos turn (Q0066). */
  private arms = armsHost({
    project: () => this.requireEngine().state,
    dir: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
    make: () => {
      if (!this.design || !this.workspace) throw new Error("What a servo turns is kept in a cell of a knowledge base: open one first");
      return this.folderFor(this.design);
    },
    addon: () => this.hostAddons.map((a) => a.arms?.()).find((a) => a),
    cells: () => scanWorkspace(this.workspace).map((d) => ({ id: d.id, title: d.name, dir: d.dir })),
    dispatch: (actor, commands, why) => void (commands.length && this.dispatchFrom(actor, commands as never, why)),
    simChanged: () => this.broadcast("simModels", { at: new Date().toISOString() }),
    filesChanged: () => this.design && this.toDesign(this.design.id, "files", { designId: this.design.id }),
  });
  /** What the open cell's sensors sense (Q0071). */
  private senseSources = sourcesHost({
    project: () => this.requireEngine().state,
    dir: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
    make: () => {
      if (!this.design || !this.workspace) throw new Error("What a sensor senses is kept in a cell of a knowledge base: open one first");
      return this.folderFor(this.design);
    },
    resultAt: () => this.hostAddons.map((a) => a.resultAt?.()).find((r) => r),
    resultPlaces: () => this.hostAddons.map((a) => a.resultPlaces?.()).find((r) => r),
    circuit: () => {
      const s = this.requireEngine().state, board = boardsOf(s)[0];
      return board && quickNetlist(s, board.symbol);
    },
    changed: () => {
      if (!this.design) return;
      this.toDesign(this.design.id, "files", { designId: this.design.id });
      this.broadcast("sources", { cell: this.design.id });
    },
  });
  /** Programs of the open cell and the live run (D0528). */
  /** Whether this one may change text files: by their access (Q0058) and their role (D0069). */
  private writesText(c: Client): boolean {
    return ["owner", "editor"].includes(this.standing(c)?.level ?? "") && roleAllows(c.actor?.role ?? DEFAULT_ROLE, "edit_design");
  }
  private arduino = new ArduinoLibraries();
  private code = new CodeHost({
    engine: () => this.requireEngine(),
    cell: () => this.design?.id,
    cellName: () => this.design?.label ?? "a cell",
    windows: (cell) => (cell === undefined ? [] : this.on(cell).filter((c) => c.actor!.kind === "human") as (Client & { actor: Actor })[]),
    who: (c) => {
      const now = this.standing(c as Client), a = c.actor;
      const person = (c as Client).access?.device ? now?.person : a.kind === "human" ? a.id : a.onBehalfOf;
      return { ...(person === undefined ? {} : { person }), owner: now?.level === "owner", edits: now?.level === "owner" || now?.level === "editor" };
    },
    writes: (c) => this.writesText(c as Client),
    here: (person) => [...this.clients.values()].some((c) => c.actor?.kind === "human" && samePerson((c.access?.device ? this.standing(c)?.person : undefined) ?? c.actor.id, person)),
    gone: (c) => (c as Client).id !== undefined && !this.clients.has((c as Client).id),
    send: (c, state) => this.send(c as Client, { event: "live", data: state as never }),
    signIn: () => !!this.gate?.signIn,
    folder: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
    kb: () => this.workspace,
    make: () => {
      if (!this.design || !this.workspace) throw new Error("Programs are kept in a cell of a knowledge base: open one first");
      return this.folderFor(this.design);
    },
    filesChanged: () => this.design && this.toDesign(this.design.id, "files", { designId: this.design.id }),
    simChanged: () => this.broadcast("simModels", { at: new Date().toISOString() }),
    arms: (net) => this.arms.forRun(net),
    sources: (net) => this.senseSources.forRun(net),
    simRun: async (params, actor) => this.handlers["sim.run"](params, { actor } as Client & { actor: Actor }) as never,
    broadcast: (event, data) => this.broadcast(event, data as never),
  });
  private maskStore = new MaskStore(() => this.workspace, () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined));
  private maskDeps: MaskHostDeps = {
    store: this.maskStore,
    libraries: this.partLibraries,
    parts: () => this.parts,
    project: () => this.engine?.state,
    now: () => new Date().toISOString(),
    bind: (p, c) => this.handlers["part.bind"](p, c as never) as Methods["part.bind"]["result"],
    dispatch: (commands, why, c) => this.dispatchFrom(c.actor, commands as never, why),
    proposes: (a) => a.kind === "agent" && this.agentEdits(a) === "propose",
    changed: () => this.broadcast("masks", { at: new Date().toISOString() }),
  };
  private maskHost = new MaskHost(this.maskDeps);
  private footprints = new FootprintLibraries();
  /** A library part's own footprint (D0556): the open design's, else a library's here. */
  private partFootprint(id: string) {
    return findPartFootprint(id, this.engine?.state, () => this.partLibraries.all().values());
  }
  /** A footprint's `.kicad_mod` text: the design's own, else KiCad's library, else a generated generic chip. */
  private footprintTextOf(id: string): string | undefined {
    return partFootprintText(this.partFootprint(id)) ?? footprintText(id);
  }
  /** Sizes and pads for placing (D0094); undefined when there are none at all here. */
  private footprintSizes(): FootprintLookup | undefined {
    const kicad = kicadFootprintLookup();
    return kicad && ((id) => { const own = partFootprintText(this.partFootprint(id)); return own ? footprintInfo(own) : kicad(id); });
  }
  /** The same, parsed for drawing. */
  private footprintOf(id: string): Footprint | undefined {
    const own = partFootprintText(this.partFootprint(id));
    return own ? parseFootprint(own) : this.footprints.get(id);
  }
  /** Footprint 3D model files, resolved locally and cached per path (D0304). */
  private modelFiles = new ModelFiles();
  /** What a part shows in 3D, for the views, the exports and the model records (D0425, Q0593). */
  private modelsHost: ModelRecordsHost & BoardModelsHost = {
    files: this.modelFiles,
    roots: () => {
      const d = this.design, ws = this.workspace, own = d && ws ? designDir(ws, d.id) : undefined, project = d && !d.own ? d.dir : own;
      return { ...(project ? { project } : {}), others: [own, ws].filter((x): x is string => !!x), fetched: fetchedKicadDirs(ws) };
    },
    workspace: () => this.workspace,
    footprint: (libId) => this.footprintOf(libId),
    partNumbers: (ref) => (this.engine ? partNumbersOf(this.engine.state, ref) : []),
    cellModel: (ref) => cellModelOf(this.partLibraries, this.engine?.state, ref), // a shared part: the design's version (Q0573)
    cellShape: (library, name) => {
      const lib = this.partLibraries.get(library), cell = Object.hasOwn(lib.cells, name) ? lib.cells[name] : Object.values(lib.cells).find((c) => (c.id ?? libraryCellId(library, c.name)) === name);
      const file = cell?.views.model3d?.stored?.file, footprint = cell && cellFootprint(library, cell);
      return cell && { ...(file && this.workspace ? { path: relKey(this.workspace, libraryFilePath(join(this.workspace, "libraries", library), file)) } : {}), ...(footprint ? { footprint } : {}) };
    },
    changed: (footprint) => {
      this.modelFiles.clear();
      this.broadcast("models3d", { footprint, at: new Date().toISOString() });
    },
  };
  /** Cells whose whiteboard blocks are being built right now, and for whom. */
  private expanding = new Map<string, string>();
  /** `sketch.expand` itself; one at a time in a cell. */
  private async expandSketch({ sketch, blocks, pace, sheet, nport }: Methods["sketch.expand"]["params"], client: { actor: Actor }): Promise<Methods["sketch.expand"]["result"]> {
    const e = this.requireEngine(), od = this.od;
    const out: { block: string; label: string; template: string; summary: string; warnings: string[] }[] = [];
    // After each wait: the cell may have been deleted, or its files changed and read again, and this copy of it put away.
    const stillOpen = () => {
      if (od && this.opened.get(od.design.id) === od) return;
      throw new Error(`Building stopped: the cell was deleted, or read again from disk, while its blocks were being built. ${out.length ? `Built before that: ${out.map((b) => b.label || b.block).join(", ")}` : "No block was built"}. If the cell is still there, look which blocks it has, then build what is missing.`);
    };
    // Any whiteboard with blocks (D0142): the one named, or the only one with blocks.
    const withBlocks = Object.values(e.state.sketches).filter(hasBlocks);
    const k = sketch ? findWhiteboard(e.state.sketches, sketch) : withBlocks.length === 1 ? withBlocks[0] : undefined;
    if (!k || !hasBlocks(k)) throw new Error(sketch ? `No whiteboard with blocks called ${sketch}` : "Say which whiteboard's blocks to expand");
    // A person's request runs as Zhinü's own plain-code builder, for them; an agent's runs as that agent. Either way a proposal.
    const actor: Actor = client.actor.kind === "agent" ? client.actor : { kind: "agent", id: `zhinu-blocks:${client.actor.id}`, model: "plain code (block templates, D0133)", provider: "zhinu (local, no AI)", onBehalfOf: client.actor.id, ...(client.actor.role ? { role: client.actor.role } : {}) };
    const target = sheet ? sheetInstances(e.state).find((i) => i.path === sheet || i.file === sheet) : undefined;
    if (sheet && !target) throw new Error(`No sheet ${sheet}`);
    const file = k.sheet ? (sheetInstances(e.state).find((i) => i.path === k.sheet)?.file ?? e.state.rootFile) : (target?.file ?? e.state.rootFile);
    const lib = (id: string) => {
      try {
        return this.libraries.get(id);
      } catch {
        return undefined;
      }
    };
    if (!this.libraries.available) throw new Error(`KiCad's symbol libraries aren't here, so blocks can't be built from templates (their parts come from KiCad's libraries). The block can be drawn with generic parts. ${kicadLibrariesHowTo("symbol")}`);
    const todo = blocksToExpand(k, blocks).filter((b) => !Object.values(e.state.sheets).some((d) => d.symbols.some((s) => s.fields[BLOCK_FIELD] === b.id)));
    // A sketch with no sheet coordinates (made in the old sketch panel): ELK lays the blocks out (left to right, signal flow), below what's there.
    const below = Math.max(0, ...Object.values(e.state.sheets[file]?.symbols ?? []).map((s) => s.at.y)) + 40;
    const elk = k.sheet ? undefined : ((await newElk()) as unknown as ElkLike);
    const placed = elk && (await layoutBlocks(blockView(e.state, undefined, [k.id]), elk, () => ({ w: 70, h: 60 }), 30));
    for (const [i, b] of todo.entries()) {
      stillOpen();
      const box = placed?.boxes.get(b.id);
      const plan = expandBlock({ project: e.state, sketch: k, file, lib, ...(nport ? { nport: true } : {}), boxFor: () => (box ? { x: 20 + box.x, y: below + box.y, w: box.w, h: box.h } : { x: 20 + i * 80, y: below, w: 70, h: 60 }) }, b);
      if (plan.commands.length) this.dispatchFrom(actor, plan.commands as never, `sketch ${k.name}: ${b.label || b.id}`, `Build "${k.name}" from the sketch`);
      out.push({ block: b.id, label: b.label, template: plan.template, summary: plan.summary, warnings: plan.warnings });
      // Block by block: each lands on its own, so the schematic shows them appearing.
      if (pace && i < todo.length - 1) await new Promise((r) => setTimeout(r, Math.min(pace, 2000)));
    }
    const proposal = Object.values(e.state.proposals).find((p) => p.agent === actor.id && p.changes.some((c) => c.decision.status === "pending"));
    return { sketch: k.id, ...(proposal ? { proposal: proposal.uuid } : {}), blocks: out, skipped: blocksToExpand(k, blocks).length - todo.length };
  }
  /** Zhinü's own board per design (D0260); its host's functions run later, once the session is built. */
  private layoutEd: LayoutEditor = new LayoutEditor({
    designId: () => this.design?.id,
    folder: () => (this.workspace && this.design ? this.folderFor(this.design) : undefined),
    folderIfAny: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
    project: () => (this.design ? this.requireEngine().state : undefined),
    netlist: () => this.netlist(),
    boardFiles: () => {
      const w = this.boardWhere();
      return w?.names.filter((n) => !/\.(step|stp)$/i.test(n)).map((name) => ({ name, data: new Uint8Array(readFileSync(join(w.dir, name))) }));
    },
    footprint: (id) => this.footprintTextOf(id),
    partFootprint: (id) => this.partFootprint(id),
    models: (parts) => boardModels(this.modelsHost, parts, { own: true }),
    step: (board, name) => boardStep(this.modelsHost, board, name),
    direct: (a) => this.agentEdits(a) === "direct",
    still,
    rules: (db) => ownLayoutRules(this.drcEnv(), db),
    changed: (designId, rev, board) => {
      if (this.design?.id === designId) this.boardCache = undefined;
      this.toDesign(designId, "layout", { designId, rev });
      if (board) this.toDesign(designId, "board", { designId });
    },
    // Whole-board steps keep the other board in the trash (D0327).
    trashBoard: (actor, why, opts) => {
      const ws = this.workspace, d = this.design;
      const dir = ws && d ? designDir(ws, d.id) : undefined;
      if (!ws || !dir) return undefined;
      const folders = boardTrashPaths(dir, !opts?.layoutOnly).filter((f) => existsSync(f)).map((f) => relative(ws, f).split(sep).join("/"));
      if (!folders.length) return undefined;
      const e = moveToTrash(ws, folders, { who: whoOf(actor), at: new Date().toISOString(), why, board: d!.id, ...(opts?.copy ? { copy: true } : {}) });
      this.boardCache = undefined;
      return e.id;
    },
    untrashBoard: (id, actor, files) => {
      if (!this.workspace) return;
      restoreTrash(this.workspace, id, { who: whoOf(actor), at: new Date().toISOString(), ...(files ? {} : { how: "undo" as const }) });
      this.boardCache = undefined;
    },
    newId: () => randomUUID(),
    now: () => new Date().toISOString(),
    // The layout rules' board facts follow the board's technology (D0322): annotations, off the undo stack.
    stackup: (set, actor, why) => {
      if (this.design) this.requireEngine().dispatch(actor, [{ type: "layout.settings.set", args: set }] as never, { why });
    },
    // The workspace's technology files in place of the shipped ones with their id (D0410).
    technologies: () => workspaceTechnologies(this.workspace),
    cells: () => this.otherCells(),
  });
  /** Schematics of cells that aren't open, for the parts that are cells (D0541), by what their folder held. */
  private cellProjects = new Map<string, { stamp: string; project?: Project; why?: string }>();
  /** The knowledge base's cells as the layout editor asks for them (layout-blocks.ts). */
  private otherCells(): OtherCells {
    const kb = this.workspace;
    let scan: WorkspaceDesign[] | undefined, read: CellEntry[] | undefined;
    const index = () => (read ??= this.cellsNow());
    return {
      footprint: (id) => this.footprintTextOf(id),
      ...(this.design ? { self: this.design.id } : {}),
      // What a part or a placed layout says its cell is, maybe before Q0084: read only, so an old folder name counts.
      idNow: (id) => this.oldName(id, index()),
      find: ({ item, design }) => {
        if (!kb) return undefined;
        scan ??= scanWorkspace(kb, index());
        let w: WorkspaceDesign | undefined;
        if (item) {
          const dir = join(kb, resolveDesignDir(kb, item, index));
          w = scan.find((x) => x.dir === dir);
        } else {
          const id = design === undefined ? undefined : this.oldName(design, index());
          w = scan.find((x) => x.id === id);
          if (!w) {
            const named = scan.filter((x) => x.name === design);
            if (named.length > 1) return `${named.length} cells are named ${design}: put its id in the part's Design field`;
            w = named[0];
          }
        }
        if (!w) return undefined;
        if (w.id === this.design?.id) return "it is this cell itself";
        let project = this.opened.get(w.id)?.engine.state;
        if (!project) {
          const stamp = folderStamp(w.dir);
          let k = this.cellProjects.get(w.id);
          if (k?.stamp !== stamp) {
            // A damaged schematic is that cell's trouble: said for its part, and nothing else here stops.
            try {
              const saved = readProjectDir(w.dir);
              k = { stamp, ...(saved ? { project: loadProject(saved).project } : {}) };
            } catch (e) {
              k = { stamp, why: `${w.name}'s schematic can't be read (${(e as Error).message})` };
            }
            this.cellProjects.set(w.id, k);
          }
          if (k!.why) return k!.why;
          project = k!.project;
        }
        return { id: w.id, name: w.name, dir: w.dir, ...(project ? { project } : {}) };
      },
    };
  }
  private prefs: PrefsStore;
  private explorerRoots: ExplorerRootsStore;
  private commandUsage: CommandUsageStore;
  private roles: RolesStore;
  private voice: VoiceHost;
  /** Who agreed to send their images or voice to which host (D0144, D0145). */
  private consent: ConsentStore;
  private unit: UnitContextHost;
  /** Part search at distributors, with the person's own keys (D0101). */
  private parts: PartSearchHost;
  /** The session map (D0078): facts, stats, and who watches it. */
  private map: SessionMapHost;
  /** Heavy work in worker processes (D0251); the server's one runner unless a test gives its own. */
  readonly jobs: JobRunner;
  /**
   * What would be lost if it stopped now, open pages aside (Q0112). `work`: a job, a chat's answer, a live run (one that nobody
   * watches ends by itself after a while), an add-on's calculation, a call that isn't answered yet. `waits`: a program is
   * connected, straight or at /mcp, and would find its session gone.
   */
  working(now = Date.now()): { work: boolean; waits: boolean; whose?: string[]; unsaid?: true } {
    // Each with who started it, as far as it says. What an agent asked for has its model's name: that is no person here.
    const by: (string | undefined)[] = [
      ...this.jobs.running().map((j) => j.by), ...this.chat.snapshot().conversations.filter((c) => c.running).map((c) => c.person), ...this.code.working().map((r) => r.by),
      ...this.hostAddons.filter((a) => a.working?.()).map(() => undefined), ...[...this.calls].filter((c) => now - c.at < CALL_COUNTS_MS).map((c) => c.by),
    ];
    const idOf = (name: string): string | undefined => {
      try {
        return this.gate?.store.personId(name);
      } catch {
        return undefined; // the list can't be read just now: work goes on all the same, nobody's by name
      }
    };
    const ids = by.map((name) => (name === undefined ? undefined : idOf(name))), whose = [...new Set(ids.filter((i) => i !== undefined))];
    return {
      work: by.length > 0,
      ...(by.length ? { whose, ...(ids.includes(undefined) ? { unsaid: true as const } : {}) } : {}),
      waits: [...this.clients.values()].some((c) => !c.info.inProcess && now - Math.max(c.since, c.called ?? 0) < PROGRAM_COUNTS_MS) || !!this.rooms?.watches.open().length,
    };
  }
  /** Calls being answered. */
  private readonly calls = new Set<{ at: number; by: string | undefined }>();
  /** The main thread's budget (Q0054): long synchronous stretches are logged with what ran. */
  readonly stalls = new StallWatch();
  private offJobs: () => void;
  private rpcUrl: () => string | undefined;
  /** Who may connect (Q0058); none in a session without a server (tests, tools). */
  readonly gate: Gate | undefined;
  /** What each person may use (Q0059): server mode only. */
  readonly limits: Limits | undefined;
  /** Where notifications are told (Q0260). */
  private notices: NoticeSink | undefined;
  private answerNews: ReturnType<typeof answersTold> | undefined;
  /** Where designs are saved; undefined = don't save (D0029). */
  private workspace: string | undefined;
  /** Lab bench (D0116): simulated instruments and hardware actions waiting for approval; started only while the add-on is on (D0127). */
  private labHost?: LabHostState;
  /** Big plots (D0464): summaries of files too big to send whole, per connection that opened them. */
  private bigPlots = new BigPlots((owner, info) => {
    const c = this.clients.get(owner);
    if (c) this.send(c, { event: "plotBig", data: info });
  });
  private labState(): LabHostState {
    return (this.labHost ??= new LabHostState({
      workspace: () => this.workspace,
      open: () => (this.engine && this.design ? { project: this.engine.state, ...(this.workspace && designDir(this.workspace, this.design.id) ? { dir: designDir(this.workspace, this.design.id)! } : {}) } : undefined),
      pendingChanged: (list) => this.broadcast("labPending", list),
      changed: (id) => this.broadcast("lab", { id }),
      consoleChanged: (e) => this.broadcast("labConsole", e),
      supplyChanged: (e) => this.broadcast("labSupply", e),
      terminalChanged: (lines) => this.broadcast("labTerminal", { lines }),
    }));
  }
  /** Scopes people share from their own desks (Q0116); part of the lab add-on. */
  private sharedLab?: SharedLab;
  private deskLab(): SharedLab {
    return (this.sharedLab ??= new SharedLab({
      workspace: () => this.workspace,
      ask: (id, q) => {
        const c = this.clients.get(id);
        if (!c) return false;
        this.send(c, { event: "labAsk", data: q });
        return true;
      },
      who: (id) => {
        const c = this.clients.get(id), now = c && this.standing(c);
        if (!c?.actor || !now || now.looks) return undefined;
        // Nobody signs in here: whoever is at this Qixi is its one person.
        if (!this.gate?.signIn) return { id: "here", name: personBehind(c.actor) ?? "you", level: now.level, alone: true };
        if (now.person === undefined) return { name: personBehind(c.actor) ?? "a program", level: now.level };
        // The app's own window is on no list (store.ts): its device says who it is.
        return { id: this.gate.store.personId(now.person) ?? `device:${c.access!.device}`, name: now.person, level: now.level, ...(c.access!.via === "key" ? { program: true as const } : {}) };
      },
      people: () => {
        try {
          return this.gate?.signIn ? this.members().map((p) => ({ id: p.id, name: p.name, level: p.level, edits: p.level !== "viewer" })) : undefined;
        } catch {
          return undefined;
        }
      },
      connections: () => [...this.clients.values()].filter((c) => c.actor).map((c) => c.id),
      wrote: (id, bytes) => {
        const c = this.clients.get(id), person = c && this.limited(c);
        if (person !== undefined) this.limits!.wrote(person, bytes);
      },
      tell: (id, e) => {
        const c = this.clients.get(id);
        if (c) this.send(c, { event: "labShared", data: e });
      },
    }));
  }
  /** Shared rooms in the Chat window (Q0122). */
  private rooms?: Rooms;
  /** People's own computers whose AI answers in their chats (Q0270). */
  readonly connected: ConnectHost;
  /** A request with a watch token (Q0124); without rooms there is none that is right. */
  watching(res: ServerResponse, token: string): void {
    if (this.rooms) this.rooms.watches.answer(res, token);
    else sayWatch(res, 401, "stop");
  }
  get settingsDir(): string {
    return this.configDir ?? process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu");
  }
  /** The bridge to Discord (Q0340), where there is one: here, or behind the line to the front. */
  discordBridge: BridgeSide | undefined;
  private discordShown: { on: boolean; links: readonly ShownLink[]; notYet?: true } = { on: false, links: [], notYet: true };
  /** What the bridge does with this knowledge base's rooms. With the add-on off it is told so, and tries again: nothing ends by it. */
  discordRooms(): RoomsSide {
    const rooms = () => {
      if (!this.features.on().has("rooms")) throw new Error("the shared rooms are turned off");
      return this.sharedRooms().discord();
    };
    const side = Object.fromEntries(SIDE_WORDS.map((w) => [w, async (o: never) => (rooms()[w as "put"] as (o: never) => Promise<unknown>)(o)])) as unknown as RoomsSide;
    side.show = async (s) => {
      const was = this.discordShown;
      this.discordShown = s;
      for (const room of new Set([...was.links, ...s.links].map((l) => l.room))) this.broadcast("rooms", { room });
      if (was.on !== s.on) this.broadcast("rooms", { room: "" });
    };
    return side;
  }
  private sharedRooms(): Rooms {
    // On no list and not the app's person: nobody the rooms could show others (a program at a server's own computer).
    const whom = (name: string): { name: string; person?: string } | undefined => {
      if (!this.gate?.signIn) return { name };
      try {
        const n = this.gate.store.named(name);
        return n.id === "" ? undefined : { name: n.name, ...(n.id ? { person: n.id } : {}) };
      } catch {
        return undefined; // the list can't be read: nobody
      }
    };
    const whoIs = (c: Client) => {
      const now = this.standing(c), name = now?.person ?? personBehind(c.actor);
      if (c.room || !c.actor || !now || now.looks || name === undefined) return undefined;
      const w = whom(name);
      if (!w) return undefined;
      // Whoever owns this knowledge base sees to its threads and tasks as the server admin does (Q0140).
      const level = now.keeps ? "owner" as const : now.level;
      if (c.actor.kind !== "agent") return { ...w, level };
      const key = c.access?.via === "key" ? this.gate?.store.list().devices.find((d) => d.id === c.access!.device) : undefined, program = programName(c.actor, c.info.inProcess, key?.label);
      const id = programId(program, key?.id, c.info.inProcess);
      return { ...w, level, program, ...(id !== undefined ? { programId: id } : {}) };
    };
    const settings = this.settingsDir;
    return (this.rooms ??= new Rooms(this.roomsHost = {
      settings,
      general: servesTheServer(),
      discord: () => this.discordShown,
      bridge: () => this.discordBridge,
      cell: (id) => this.cellsNow().find((c) => c.id === id)?.title,
      kb: () => (this.workspace && isKb(this.workspace) ? this.workspace : undefined),
      who: (id) => {
        const c = this.clients.get(id);
        return c && whoIs(c);
      },
      isNew: (id) => {
        const c = this.clients.get(id);
        return !!c && this.isNew(c);
      },
      onlyLooks: (id) => !!(this.clients.get(id) && this.standing(this.clients.get(id)!)?.looks),
      people: () => {
        if (!this.gate?.signIn) return undefined;
        const list = this.members(), app = this.gate.store.appPerson;
        return [...list.map((p) => ({ name: p.name, person: p.id, level: this.gate!.keeps(p.id) ? "owner" as const : p.level })), ...(app && !list.some((p) => samePerson(p.name, app)) ? [{ name: app, level: "owner" as const }] : [])];
      },
      connected: () => [...this.clients.values()].flatMap((c) => {
        const w = whoIs(c);
        return w && !(c.info.inProcess && c.actor?.kind === "human") ? [{ ...w, called: c.called ?? c.since }] : [];
      }),
      // One that answers in its person's own chat (Qixi Connect) doesn't look into rooms by itself.
      programs: (w) => (this.gate?.signIn ? this.gate.store.programs(w.name).filter((p) => !p.computer).map((p) => ({ id: programId("", p.id, false)!, name: keyName(p.name) })) : []),
      outside: (id) => {
        const c = this.clients.get(id);
        if (!c || c.info.inProcess || c.follow !== undefined) return undefined;
        // What this connection was let in with, not the connection: the agent's program may close it and still listen.
        const as = { access: c.access, actor: c.actor, info: c.info } as Client;
        const who = () => whoIs(as), was = whoIs(as)?.person;
        // Only what the lists say. A knowledge base's own process hears of the keys of its people alone, so there a key that is gone may only have lost its way in here.
        const gone = (): "ended" | "shut" | undefined => {
          const store = this.gate?.store;
          if (c.access?.via !== "key" || !store) return undefined;
          try {
            if (store.byDevice(c.access.device!)) return !this.standing(as) || this.standing(as)!.looks ? "shut" : undefined;
            return !this.gate!.behind || store.people().some((p) => p.id === was) || store.leftTheServer().gone.some((p) => p.id === was) ? "ended" : "shut";
          } catch {
            return undefined; // the list can't be read
          }
        };
        // With a key of its own it came by the address people use; any other program is on this computer.
        const far = c.access?.via === "key" ? this.gate?.addresses()[0] : undefined, near = this.rpcUrl()?.replace(/^ws(s?):\/\/([^/]+)\/.*$/, "http$1://$2");
        const at = far ?? near;
        if (at === undefined) return undefined;
        return { who, gone, url: `${at}${ROOM_WATCH_PATH}`, ...(far === undefined ? { local: true as const } : {}) };
      },
      tell: (room) => this.broadcast("rooms", { room }),
      called: (to, by, room, agent, from) => { if (to.person !== undefined) this.notices?.tell({ person: to.person, kind: agent ? "asks" : "called", ...(agent ? { what: "agent" as const } : {}), who: by, from: from.person ?? from.name, room }); },
      accepted: (w) => !this.gate?.signIn || this.gate.rulesLater || w.person === undefined || this.safety.accepted({ name: w.name, id: w.person }),
      agreed: (w, to) => this.safety.agreed(w.person === undefined ? { name: w.name } : { name: w.name, id: w.person }, to.id),
      wants: (w, to) => {
        const key = w.person ?? personKey(w.name), had = this.wanted.get(key) ?? new Map<string, AiAsk>(), told = this.wantedTold.get(key);
        for (const a of to) (had.delete(a.id), had.set(a.id, a));
        this.wanted.set(key, new Map([...had].slice(-MOST_WANTED)));
        // Once for each it wants to call, not at every try, and not one after the other when it goes round many: one held back is told at a later try.
        if (w.person !== undefined && to.some((a) => !told?.of.has(a.id)) && Date.now() - (told?.at ?? -Infinity) >= WANTED_AGAIN_MS) this.wantedTold.set(key, { at: Date.now(), of: new Set(this.wanted.get(key)!.keys()) }), this.notices?.tell({ person: w.person, kind: "asks", what: "ok" });
      },
      blocked: (w, by) => this.safety.blocked(w.person === undefined ? { name: w.name } : { name: w.name, id: w.person }, by),
      ais: { named: (w, window) => this.ai.aisOf(w, window), of: (w, ai) => this.ai.aiOf(w, ai), ask: (w, ai, { work, ...q }) => this.ai.askAs(w, ai, work ? { ...q, work: (r) => this.answerInRoom(w, work, r, q) } : q), outdated: (w, ai, why) => this.ai.outdated(w, ai, why) },
      mayKnowTask: (task, w) => this.sharedTasks().mayKnow(task, w),
      own: (w) => this.ownCalls().waking(w),
      given: (w) => this.sharedTasks().given(w),
    }));
  }
  /** One answer in a room that may use tools (Q0572, section 3): a connection of its own for as long as it takes, held to the list by `handlerFor`. */
  private async answerInRoom(w: Whom, work: RoomWork, { config, access }: { config: ChatConfig; access: ModelAccess }, q: { system: string; text: string; tokens: number; signal: AbortSignal }) {
    const Socket = memorySocket((ws) => this.connect(ws, { inProcess: true, room: { work, signal: q.signal, ...(w.person !== undefined ? { person: w.person } : {}) } }));
    const actor: Actor = { kind: "agent", id: work.id, model: config.model, provider: `${access.label}, in a shared room`, onBehalfOf: w.name, askedBy: work.asked };
    return answerWithTools({ config, access, connect: () => connectSession("memory:", actor, Socket), ...q });
  }
  /** Cells that an answer in a room changes now: by folder, or by what the call named where there is none yet. */
  private readonly roomCells = new Map<string, Client>();
  /** The first change takes the cell until that answer ends: another answer's stops there, and its AI says so. */
  private takeCell(client: Client, method: string, params: unknown): void {
    const target = ROOM_TARGETS.get(method), p = (params ?? {}) as Record<string, unknown>, files = method.startsWith("niulang."); // held to its files too, as they are written
    if (target === undefined) throw new Error(`An agent that answers in a shared room can't do that: nothing says which cell ${method} changes`);
    if (target === "new" || target === "files") return;
    const index = this.cellsNow(), find = (x: string) => (this.workspace ? resolveCell(this.workspace, x, index)?.dir : undefined);
    if (target === "open") {
      const open = this.designIdOf(client);
      if (open !== undefined) this.takeCellAt(client, find(open) ?? open);
      return;
    }
    const named = target.map((k) => p[k]).find((x): x is string => typeof x === "string" && !!x);
    if (named !== undefined) this.takeCellAt(client, find(named) ?? `new ${named}`);
    else if (!files) throw new Error(`Say which cell ${method} is to change (${target.join(" or ")})`);
  }
  private takeCellAt(client: Client, at: string | undefined): void {
    if (at === undefined) return;
    const other = this.roomCells.get(at);
    if (other && other !== client && this.clients.has(other.id)) throw new Error(`${other.room!.work.name} is changing this cell now. Wait, or work on another one.`);
    this.roomCells.set(at, client);
  }
  /** Calls to a person's own programs from their own chat (Q0490). */
  private callsOfOwn?: OwnCalls;
  private ownCalls(): OwnCalls {
    if (this.callsOfOwn) return this.callsOfOwn;
    const rooms = this.sharedRooms(), h = this.roomsHost!, theirs = (w: Whom) => [...this.clients.values()].filter((c) => sameWhom(h.who(c.id), w));
    return (this.callsOfOwn = new OwnCalls({
      file: join(this.settingsDir, "rooms", "own-calls.json"),
      who: h.who, programs: (w) => rooms.programsNow(w), agreed: (w) => h.agreed(w, agentGoesTo(w, true)), now: () => host.now(),
      show: (w, chat, e) => {
        for (const c of theirs(w)) {
          const its = this.chatCurrent.get(c.id) ?? this.chatShown.get(c.id);
          if (c.actor?.kind === "human" && !c.info.inProcess && its?.id === chat.id && its.dir === chat.dir) this.send(c, { event: "chat", data: e });
        }
      },
      changed: (w) => {
        rooms.wake();
        // Only their own pages and programs hear that there was something.
        for (const c of theirs(w)) this.send(c, { event: "rooms", data: { room: "" } });
      },
      answered: (w, ai, chat) => { if (w.person !== undefined) this.notices?.tell({ person: w.person, kind: "answer", ai, chat }); },
    }));
  }
  /** Whose own programs this page's words may go to; undefined: the rooms are off here, or this is nobody they know. */
  private ownCaller = (c: Client) => (this.features.on().has("rooms") ? (this.sharedRooms(), this.roomsHost!.who(c.id)) : undefined);
  private programNames = (list: unknown): string[] => {
    if (list === undefined) return [];
    if (!Array.isArray(list) || !list.every((x) => x && typeof x === "object" && typeof x.id === "string" && typeof x.called === "string" && x.called.trim())) throw new Error("A program is called by its id and its name");
    if (new Set(list.map((x) => x.id)).size !== list.length) throw new Error("Each program is called once in a message");
    return list.map((x) => oneLine(x.called, 80));
  };
  /** The programs of a person's own that a message calls, before anything of it is kept (Q0490, Q0510). `others`: who else it calls. */
  private toPrograms(c: Client & { actor: Actor }, list: { id: string; called: string }[], text: string, others: string[], beside: "note" | "question", without = 0): { caller: RoomsWho; to: ToProgram[] } {
    const names = this.programNames(list), caller = this.ownCaller(c);
    if (others.length + names.length > ROOM_LIMITS.calls) throw new Error(`A message calls at most ${ROOM_LIMITS.calls} AIs`);
    if (!caller) throw new Error("Programs of your own can't be called here now: the shared rooms are off, and they hear a call through them");
    if (!text.trim()) throw new Error("Write something first");
    const to = list.map((x, i): ToProgram => {
      const beyond = [...others, ...names.filter((_, j) => j !== i)];
      return { ...this.ownCalls().to(caller, x), ...(beyond.length ? { with: beyond } : {}), ...(beside === "question" || i ? { beside } : {}), ...(without ? { without } : {}) };
    });
    // The same OK as for "@my agent" in a room (Q0420).
    const asks = agentGoesTo(caller, true);
    if (asks && !this.roomsHost!.agreed(caller, asks)) throw needsAiOk(asks);
    return { caller, to };
  }
  /** Into the chat, one note for each, and then all of them are woken. */
  private keepFor(c: Client & { actor: Actor }, { caller, to }: { caller: RoomsWho; to: ToProgram[] }, text: string, chat: { dir: string; id: string }, cell: Parameters<typeof appendExchange>[3], about: Partial<ChatExchange>): void {
    const at = host.now(), added: string[] = [];
    try {
      for (const t of to) {
        this.ownCalls().add(caller, t, at, chat);
        added.push(t.call);
      }
      appendExchanges(chat.dir, chat.id, to.map((t) => ({ ...about, at, by: c.actor.id, model: "", question: "", answer: NOTE_ANSWER, tools: [], note: text, toProgram: t })), cell, this.named(c).id);
    } catch (e) {
      for (const call of added) this.ownCalls().drop(call);
      throw e;
    }
    this.ownCalls().there(caller);
  }
  /** A saved chat as this page has it. */
  private withCalls(c: Client, h: ChatExchange[]): ChatExchange[] {
    const w = h.some((x) => x.toProgram) ? this.ownCaller(c) : undefined;
    return w ? this.ownCalls().shown(w, h) : h;
  }
  /** The knowledge base's list of tasks (Q0125), beside the rooms and for the same people. */
  private roomsHost?: RoomsHost;
  private tasks?: Tasks;
  /** Closed cells read for a task's checks and changes, with the files' stamp; the 4 newest. */
  private taskCells = new Map<string, { sig: string; cell: CellNow }>();
  private sharedTasks(): Tasks {
    if (this.tasks) return this.tasks;
    this.sharedRooms();
    const h = this.roomsHost!;
    const cells = cellLinks({
      list: () => {
        const all = this.allDesigns().map(({ id, label }) => ({ id, label })), has = new Set(all.map((c) => c.id));
        return [...all, ...this.cellsNow().filter((c) => !has.has(c.id)).map((c) => ({ id: c.id, label: c.title }))];
      },
      now: (id) => {
        const open = this.opened.get(id);
        if (open) return { project: open.engine.state, history: this.as({ pinned: open }, () => this.handlers["query.history"]({}, undefined as never)) as HistoryBatch[] };
        const dir = this.workspace ? designDir(this.workspace, id) : undefined;
        if (!dir) return undefined;
        const sig = `${dir} ${folderStamp(dir)}`, had = this.taskCells.get(id);
        if (had?.sig === sig) return had.cell;
        // Only looked at: what this session's knowledge is merged against stays (workspace.ts).
        const saved = readProjectDir(dir, { remember: false }), loaded = saved && loadProject(saved), cell = loaded && { project: loaded.project, history: loaded.history };
        this.taskCells.delete(id);
        if (cell) this.taskCells.set(id, { sig, cell });
        for (const k of [...this.taskCells.keys()].slice(0, -4)) this.taskCells.delete(k);
        return cell;
      },
      pads: () => (this.footprints.available ? this.footprints.lookup() : undefined),
      is: (a, by) => (a.kind === "agent") === !!by.agent && samePerson(personBehind(a) ?? "", by.name),
    });
    return (this.tasks = new Tasks({
      settings: h.settings, kb: h.kb, who: h.who, isNew: (id) => !!h.isNew?.(id), people: h.people, connected: h.connected, programs: (w) => this.sharedRooms().programNames(w), wake: () => this.sharedRooms().watches.look(), ...cells,
      tell: (counts, changed) => {
        for (const c of this.clients.values()) if (c.actor?.kind === "human") this.send(c, { event: "tasks", data: { counts, cells: changed } });
      },
      nudge: (to, counts) => {
        for (const c of this.clients.values()) {
          if (c.actor?.kind !== "agent") continue;
          const w = "who" in to ? h.who(c.id) : undefined;
          if ("who" in to ? sameWhom(w, to.who) && (to.who.programId === undefined || w!.programId === to.who.programId) : c.id === to.connection) this.send(c, { event: "tasks", data: { counts, cells: [], you: true } });
        }
      },
    }));
  }
  /** A call of an agent's went through: a sign of life for the task it has, and noted there if it changed something. */
  private tasksSaw(client: Client & { actor: Actor }, method: string, params: unknown): void {
    if (client.actor.kind !== "agent" || !this.features.on().has("rooms") || !this.workspace || !isKb(this.workspace) || /^(hello|features\.|addons\.tools)/.test(method)) return;
    try {
      const tasks = this.sharedTasks(), w = this.roomsHost!.who(client.id), p = (params ?? {}) as { assembly?: unknown; item?: unknown };
      if (!w) return;
      // Niulang's own calls name their cell; the others are about the one that is open.
      const named = method.startsWith("niulang.") ? [p.assembly, p.item].find((x): x is string => typeof x === "string") : undefined;
      const cell = named === undefined ? this.designIdOf(client) : this.cellsNow().find((c) => c.id === named || c.folder === named)?.id;
      const failed = (e: Error) => console.error(`Qixi: the task list couldn't note what an agent did: ${e.message}`);
      if (cell !== undefined && !ONLY_READS.has(method) && (METHOD_CAPABILITIES[method] ?? this.hostCaps[method]) === "edit_design") {
        const label = this.opened.get(cell)?.design.label ?? this.cellsNow().find((c) => c.id === cell)?.title ?? cell;
        void tasks.changed({ name: w.name, person: w.person, agent: true, program: w.program, ...(w.programId !== undefined ? { programId: w.programId } : {}) }, { kind: "cell", id: cell, label }).catch(failed);
      }
      void tasks.alive(client.id, w, cell).catch(failed);
    } catch (e) {
      console.error(`Qixi: the task list couldn't note what an agent did: ${(e as Error).message}`);
    }
  }
  /** Somebody changed an open cell: noted with the task they, or their agent, have. */
  private taskChange(od: OpenDesign, txn: Transaction): void {
    if (!this.features.on().has("rooms") || !this.workspace || !isKb(this.workspace)) return;
    const what = changeIn(txn), name = personBehind(txn.actor);
    if (!what || name === undefined) return;
    try {
      const people = this.sharedTasks() && this.roomsHost!.people(), who: Whom | undefined = people ? people.find((x) => samePerson(x.name, name)) : { name };
      // Which program of theirs: the one whose connection has this actor.
      const c = txn.actor.kind === "agent" ? [...this.clients.values()].find((x) => x.actor?.id === txn.actor.id) : undefined, programId = c && this.roomsHost!.who(c.id)?.programId;
      if (who) void this.tasks!.changed({ name: who.name, person: who.person, ...(txn.actor.kind === "agent" ? { agent: true as const, ...(programId !== undefined ? { programId } : {}) } : {}) }, { kind: "cell", id: od.design.id, label: od.design.label }, what === "notes").catch((e: Error) => console.error(`Qixi: the task list couldn't note a change: ${e.message}`));
    } catch (e) {
      console.error(`Qixi: the task list couldn't note a change: ${(e as Error).message}`);
    }
  }
  /** Which add-ons are on (D0127), and the handlers of those that are (none for an add-on that is off). */
  private features: FeaturesHost;
  private addon: Partial<{ [M in AddonMethod]: Handler<M> }> = {};
  /** Add-ons the host passed in (D0224 §1, D0225), their tools with `module` set, and the capabilities their methods need. */
  private hostAddons: (HostAddon & { tools: ToolDef[] })[] = [];
  /** Stops the workspace watch (kb-watch.ts, Niulang D0052). */
  private offKbWatch?: () => void;
  private hostCaps: Record<string, Capability> = {};
  /** Ink and whiteboards kept in the knowledge base, with no design open (D0226). */
  /** The knowledge base's index for ink calls, opened in a worker thread (Q0054). */
  private kbIndex = new KbIndexWorker();
  private kbInk = kbInkHandlers(() => this.workspace, (root) => this.kbIndex.nodes(root));

  /** Whose ring one is, for the pages: made up, as a connection's own id is nothing to hand out. */
  private readonly pointers = new WeakMap<Client, string>();
  /** Who may have a ring up: clear_my_overlays asks the pages only then, as one that sleeps would hold it up for nothing. */
  private readonly ringing = new WeakSet<Client>();
  /** Questions to pages where a control is, until they are answered (view.point). */
  private readonly pointing = new Map<string, { asked: Set<string>; answer(id: string, a: PointAnswer): void }>();

  /**
   * The window a connection follows (D0189): the one it named, else its person's window used last (an agent's
   * person is the one it acts for). A person's connection that hasn't opened a design (a script) reads that
   * window's; its own design.open opens one for itself (`openerOf`).
   */
  private leaderOf(c: Client, depth = 0): Client | undefined {
    if (c.room || c.standalone || c.designId || c.nowhere !== undefined || depth > 4) return undefined;
    if (c.follow) {
      const l = this.at(c.follow);
      // Its page is gone or gave the answer away: what that had open, or nothing; never another window of theirs (Q0250).
      if (l && this.away.has(c.follow)) return l;
      // A window, or (an agent started by an agent) whatever that one follows.
      if (l && l !== c) return l.designId ? l : (this.leaderOf(l, depth + 1) ?? l);
    }
    if (!c.actor) return undefined;
    const person = c.actor.kind === "agent" ? c.actor.onBehalfOf : c.actor.id;
    // A page's per-window connections (D0456) are never followed by choice: the page's own connection is the window.
    const windows = [...this.clients.values()].filter((x) => x !== c && x.designId && x.actor?.kind === "human" && !x.scoped);
    const pick = (xs: Client[]) => xs.sort((a, b) => b.active - a.active)[0];
    const own = pick(windows.filter((x) => person && x.actor!.id === person));
    // Someone signed in never lands in another person's window (Q0058).
    return c.actor.kind === "agent" && !this.signedIn(c) ? (own ?? pick(windows)) : own;
  }

  /** The jobs that went on when each of a computer's programs came: one belongs to one of these, and to no later one. */
  private readonly cameFor = new WeakMap<Access, ReadonlySet<string>>();

  /** The AI on a person's own computer (Q0270): it has a key of its own and says no window, but works for a chat. */
  private ofComputer = (a: Access | undefined): boolean => a?.via === "key" && !!this.gate?.store.isComputer(a.device!);
  /** A program came with a key: at its first word, which is before its first tool call (index.ts, `/mcp`). */
  came(a: Access): void {
    if (this.ofComputer(a) && !this.cameFor.has(a)) this.cameFor.set(a, new Set(this.connected.working(a.device!).flatMap((j) => (j.asked !== undefined ? [j.id] : []))));
  }

  /**
   * Such an AI works where its question was asked, like the chat's own (Q0250 point 10), never in the window its person used
   * last. Looked at anew for every call: the answer may be over, or another one begun. Which answer a program works for it
   * doesn't say, so while several go on in different cells it changes nothing.
   */
  private atWork(c: Client): void {
    if (!c.actor || !this.ofComputer(c.access)) return;
    this.came(c.access!);
    const was = this.designIdOf(c), all = this.connected.working(c.access!.device!), going = all.flatMap((j) => (j.asked !== undefined ? [{ id: j.id, asked: j.asked, place: this.chat.placeOf(j.asked) }] : []));
    const came = this.cameFor.get(c.access!)!, its = going.filter((j) => came.has(j.id)), job = its[0];
    const where = (place: string | undefined) => {
      const l = place === undefined ? undefined : this.at(place), shows = l && (l.shows ?? this.appAddon(l)?.chatHome?.(l.id));
      return l && JSON.stringify([this.designIdOf({ ...c, designId: undefined, nowhere: undefined, follow: place }), shows?.id]);
    };
    c.nowhere = !job ? WORK.over : new Set(going.map((j) => where(j.place))).size > 1 || all.some((j) => j.asked === undefined && came.has(j.id)) ? WORK.several : job.place === undefined ? WORK.over : undefined;
    c.ofChat = c.nowhere === undefined ? job!.asked : undefined;
    c.follow = c.nowhere === undefined ? job!.place : undefined;
    if (c.follow !== undefined) this.agentWindows.set(c.actor.id, c.follow);
    const now = this.designIdOf(c);
    if (now !== undefined && now !== was) this.send(c, { event: "opened", data: { designId: now } });
  }
  /** The chat's agent, and nobody knows any more in which cell: never in another one, and the answer ends (Q0250). */
  private placeKnown(c: Client): void {
    const chat = c.follow && !this.at(c.follow) ? this.chat.workingIn(c.follow) : undefined;
    if (chat !== undefined) throw (this.endAnswer(chat, ENDED.place), new Error(ENDED.place));
  }

  /**
   * One of several programs of its person that are connected now, each with a key of its own (Q0125): what it opens is open for itself.
   * In their person's window the last to open one would take all the others along, and they would write there.
   */
  private oneOfSeveral(c: Client): boolean {
    const key = (x: Client) => (x.actor?.kind === "agent" && x.access?.via === "key" && x.follow === undefined && !this.ofComputer(x.access) ? x.access.device : undefined);
    const mine = key(c), person = mine === undefined ? undefined : this.standing(c)?.person;
    return person !== undefined && [...this.clients.values()].some((x) => { const k = key(x); return k !== undefined && k !== mine && samePerson(this.standing(x)?.person ?? "", person); });
  }

  /** Whose design design.open changes: the window an agent (or a connection that named one) follows; a person's connection opens its own. */
  private openerOf(c: Client): Client {
    if (this.oneOfSeveral(c)) return c;
    const l = this.leaderOf(c);
    return l && (c.follow || c.actor?.kind === "agent") ? l : c;
  }

  /**
   * The design a connection is on: its own, or its window's (D0189), else the design opened last in the
   * session. A connection that hasn't opened one never sees nothing while a design is open (an agent's
   * bridge reconnecting, a viewer joining an agent that opened one with no window around). Where people sign in, a
   * person's window that has opened none is on none: not in the work of whoever opened one last (Q0074).
   */
  private designIdOf(c: Client): string | undefined {
    if (c.designId) return c.designId;
    if (c.nowhere !== undefined || c.room) return undefined;
    const l = this.leaderOf(c);
    if (l?.designId) return l.designId;
    if (l && [...this.away.values()].some((a) => a.client === l)) return undefined;
    const person = this.personAmongOthers(c);
    if (!person) return this.lastOpened();
    // Their agent with no window of theirs about: the cell they had last, while it is open (hello opens it again).
    const own = !l && c.actor?.kind === "agent" ? this.lastOf.get(person) : undefined;
    return own && this.opened.has(own) ? own : undefined;
  }

  /** Who opened the last cell (`recent`), when they signed in with a device of theirs. */
  private recentOf?: string | undefined;

  /** The cell each person had last, where people sign in (Q0074): their agent works there when they have no window open. */
  private lastOf = new Map<string, string>();

  /**
   * The person this connection is or works for, where people sign in (Q0074); undefined on one's own computer. An agent is
   * as the window it follows; with none (Claude Code through the bridge), a Qixi server is always among others, and any
   * other Qixi with sign-in is once somebody else, signed in with a device of theirs, opened the last cell.
   */
  private personAmongOthers(c: Client, depth = 0): string | undefined {
    if (c.room) return this.gate?.signIn && c.actor ? personBehind(c.actor) : undefined;
    if (c.actor?.kind !== "agent") return amongOthers(c.access) ? c.actor?.id : undefined;
    const l = c.follow && depth <= 4 ? this.at(c.follow) : this.leaderOf(c);
    if (l && l !== c) return this.personAmongOthers(l, depth + 1);
    const me = c.actor.onBehalfOf;
    return this.gate?.server || amongOthers(c.access) || (this.recentOf !== undefined && !samePerson(this.recentOf, me ?? "")) ? me : undefined;
  }

  /** An agent with no window of its person's about, where people sign in: that person's own last cell is opened again if it was put away, or none (deleted since, or never one). */
  private async reopenOwn(client: Client & { actor: Actor }): Promise<void> {
    const person = client.actor.kind === "agent" && !client.room && !client.designId && !this.leaderOf(client) ? this.personAmongOthers(client) : undefined;
    if (!person || client.nowhere !== undefined || this.designIdOf(client)) return;
    const ids = new Set([this.lastOf.get(person), ...(this.prefs.cells(person).recent?.zhinu ?? []).map((r) => r.id)]);
    const there = new Set(this.allDesigns().map((d) => d.id)), id = [...ids].find((x) => x !== undefined && there.has(x));
    if (!id) return;
    try {
      await this.handlers["cell.open"]({ id }, client);
      this.lastOf.set(person, id);
    } catch {
      return; // it can't be read: on none, as with no cell
    } finally {
      client.designId = undefined; // following still: a window the person opens later leads it
    }
  }

  /** Who asks, where people sign in: their own things come first there. Undefined on one's own computer. */
  private asker(c: Client & { actor: Actor }): Asker | undefined {
    const person = this.personAmongOthers(c);
    return person ? { person, people: this.gate?.store.list().people.map((p) => p.name) ?? [] } : undefined;
  }

  /** The design opened last, while it is open. */
  private lastOpened(): string | undefined {
    return this.recent && this.opened.has(this.recent) ? this.recent : undefined;
  }

  private openOf(c: Client): OpenDesign | undefined {
    const id = this.designIdOf(c);
    return id ? this.opened.get(id) : undefined;
  }

  /**
   * The open design of the connection whose message is being handled (or the one pinned for a save). Work
   * outside any message (the session map's refresh, lab instruments) sees the design opened last.
   */
  private get od(): OpenDesign | undefined {
    const s = this.context.getStore();
    if (!s) return this.recent ? this.opened.get(this.recent) : undefined;
    return "pinned" in s ? s.pinned : this.openOf(s);
  }
  private get engine(): Engine | undefined {
    return this.od?.engine;
  }
  private get design(): DesignSource | undefined {
    return this.od?.design;
  }
  private get sources(): Map<string, string> {
    return this.od?.sources ?? new Map();
  }
  private set sources(v: Map<string, string>) {
    if (this.od) this.od.sources = v;
  }
  private get netCache() {
    return this.od?.netCache;
  }
  private set netCache(v) {
    if (this.od) this.od.netCache = v;
  }
  private get savedHistory(): HistoryBatch[] {
    return this.od?.savedHistory ?? [];
  }
  private get boardCache() {
    return this.od?.boardCache;
  }
  private set boardCache(v) {
    if (this.od) {
      this.od.boardCache = v;
      if (!v) this.od.boardLoading = this.od.fillsLoading = undefined; // a load still running is for the old board: it won't be kept
    }
  }

  /** Clients on a design (their own or their window's). */
  private on(designId: string): Client[] {
    return [...this.clients.values()].filter((c) => c.actor && this.designIdOf(c) === designId);
  }

  /** An event about one design, only to the connections on it (D0189). */
  private toDesign<E extends keyof Events>(designId: string, event: E, data: Events[E]) {
    for (const c of this.on(designId)) this.send(c, { event, data });
  }

  /** Presence of the others on the same design, to each connection on it. */
  private sendPresence(designIds: Iterable<string | undefined>) {
    for (const id of new Set(designIds)) {
      if (!id) continue;
      const list = [...this.presence.values()].filter((p) => {
        const c = this.clients.get(p.connection);
        return c && this.designIdOf(c) === id;
      });
      this.toDesign(id, "presence", list);
    }
  }

  // ---- Several people on one cell (D0524) ----------------------------------------------------------------

  private colours = new PersonColours();
  /** The cells whose windows were last told of more than one person: they also hear when one is left. */
  private shared = new Set<string>();

  /** The person a connection works for: itself; an agent's: the one whose window it follows, else the one it names. */
  private personFor(c: Client): string | undefined {
    return c.actor?.kind === "human" ? c.actor.id : (personBehind(this.leaderOf(c)?.actor) ?? personBehind(c.actor));
  }

  /** The cell a person's window has open itself (Niulang: its item); scripts' and agents' borrowed cells don't count. */
  private hereOf(c: Client): string | undefined {
    if (c.actor?.kind !== "human" || c.info.inProcess || !this.clients.has(c.id)) return undefined;
    const a = this.appAddon(c);
    const item = a?.chatHome?.(c.id)?.id;
    return a ? (item ? `${a.manifest.app}:${item}` : undefined) : c.designId;
  }

  private windowsHere(here: string): (Client & { actor: Actor })[] {
    return [...this.clients.values()].filter((c): c is Client & { actor: Actor } => !!c.actor && c.here === here);
  }

  /** Those who are in this knowledge base, without who only looks at the shared one (Q0142). */
  private members() {
    return this.gate!.store.people().filter((p) => !this.gate!.onlyLooks(p.id));
  }

  /** Who is on a cell, for one reader: one line per person, in their colours' order. */
  private peopleHere(here: string, reader: string | undefined): PersonHere[] {
    const od = this.opened.get(here);
    const out: PersonHere[] = [];
    for (const c of this.windowsHere(here)) {
      const person = c.actor.id;
      if (out.some((p) => samePerson(p.person, person))) continue;
      const you = reader !== undefined && samePerson(reader, person);
      if (!you && this.standing(c)?.looks) continue;
      const sel = you ? null : od?.selections.get(person);
      const picked = you ? [] : this.windowsHere(here).flatMap((w) => (samePerson(w.actor.id, person) ? (w.picked ?? []) : []));
      const board = [...(sel?.board ?? []), ...[...new Set(picked)].filter((r) => !sel?.board.some((k) => k.type === "footprint" && k.refdes === r)).map((refdes) => ({ type: "footprint" as const, refdes }))];
      const level = this.signedIn(c) ? this.standing(c)?.level : undefined;
      out.push({ person, colour: this.colours.colour(person), ...(you ? { you } : {}), ...(level ? { level } : {}), ...(sel || board.length ? { selection: { anchors: sel?.anchors ?? [], board } } : {}) });
    }
    return out.sort((a, b) => a.colour - b.colour);
  }

  /** Tell a cell's windows who is here. One person alone hears nothing (unless someone just left them alone). */
  private sendPeople(here: string): void {
    const windows = this.windowsHere(here);
    const many = windows.some((c) => !samePerson(c.actor.id, windows[0]!.actor.id));
    if (!many && !this.shared.has(here)) return;
    if (many) this.shared.add(here);
    else this.shared.delete(here);
    for (const c of windows) this.send(c, { event: "people", data: this.peopleHere(here, c.actor.id) });
  }

  /** The other people's windows on a window's cell. */
  private othersHere(c: Client): Client[] {
    const me = c.actor?.id;
    return c.here && me !== undefined ? this.windowsHere(c.here).filter((x) => !samePerson(x.actor.id, me)) : [];
  }

  /** After something that may have changed which cell windows are on: the cells left and joined hear it. */
  private syncHere(clients: Iterable<Client> = this.clients.values()): void {
    const changed = new Set<string>(), moved: Client[] = [];
    for (const c of clients) {
      const now = this.hereOf(c), was = c.here;
      if (now === was) continue;
      if (now !== undefined) c.here = now;
      else delete c.here;
      delete c.picked;
      if (now !== undefined) changed.add(now);
      if (was === undefined || !c.actor) continue;
      changed.add(was);
      if (this.shared.has(was)) moved.push(c);
      const person = c.actor.id;
      const left = this.windowsHere(was);
      if (left.some((x) => samePerson(x.actor.id, person))) continue;
      const od = this.opened.get(was);
      od?.moves.schematic.forget(person);
      od?.moves.layout.forget(person);
      // Alone, their selection stays for their agent, as before D0524; with others here it left with them.
      if (left.length) od?.selections.set(person, null);
    }
    if (!changed.size) return;
    this.colours.keep([...this.clients.values()].flatMap((c) => (c.actor?.kind === "human" ? [c.actor.id] : [])));
    for (const here of changed) this.sendPeople(here);
    // Out of company: sendPeople says nothing on a cell where they are alone.
    for (const c of moved) if (!c.here || !this.shared.has(c.here)) this.send(c, { event: "people", data: c.here ? this.peopleHere(c.here, c.actor!.id) : [] });
  }

  /** `actor` moved parts of a cell: the people who had moved them last, and are here, are told (the later move stays). */
  private partsMoved(od: OpenDesign, view: "schematic" | "layout", actor: Actor, parts: { key: string; ref: string }[]): void {
    const person = personBehind(actor);
    if (person === undefined || !parts.length) return;
    const refs = new Map(parts.map((p) => [p.key, p.ref]));
    for (const [who, keys] of od.moves[view].moved(person, [...refs.keys()]))
      for (const c of this.windowsHere(od.design.id))
        if (samePerson(c.actor.id, who)) this.send(c, { event: "movedAfterYou", data: { by: person, ...(actor.kind === "agent" ? { agent: true as const } : {}), parts: keys.map((k) => refs.get(k)!), view } });
  }

  /** Save and close the designs no connection is on any more (D0189). */
  private release() {
    for (const [id, od] of this.opened) {
      // The design opened last stays open: a connection that hasn't opened one (a reconnecting bridge) lands on it.
      // One whose whiteboard is being built stays until that is done (batch 47 item 5): what came later wasn't saved.
      if (id === this.recent || this.on(id).length || this.expanding.has(id) || [...this.away.values()].some((a) => a.client.designId === id)) continue;
      if (!this.flushOne(od)) continue; // neither saved nor kept: this is the only copy
      clearTimeout(od.saveTimer);
      this.opened.delete(id);
    }
  }

  /**
   * The person's windows something an asker shows goes to (view.show, tabs, plots, D0189): those of the person
   * it acts for (all people's if it says none) on the asker's design; all of theirs if none is on it.
   */
  private windowsFor(asker: Client & { actor: Actor }): Client[] {
    const forWhom = asker.actor.kind === "agent" ? asker.actor.onBehalfOf : asker.actor.id;
    const theirs = [...this.clients.values()].filter((c) => c.actor?.kind === "human" && (!forWhom || c.actor.id === forWhom));
    const id = this.designIdOf(asker);
    const here = id ? theirs.filter((c) => c.designId === id) : [];
    return here.length ? here : theirs;
  }

  /**
   * The one window a walkthrough plays in (D0193): the window the asker follows (a chat's agent: the window it was
   * asked in), else the person's window used last on the asker's design. Undefined when none of theirs is on it.
   */
  private windowFor(asker: Client & { actor: Actor }): Client | undefined {
    const id = this.designIdOf(asker);
    const here = this.windowsFor(asker).filter((c) => id && c.designId === id);
    const l = this.leaderOf(asker);
    if (l && here.includes(l)) return l;
    if (here.includes(asker)) return asker;
    return here.sort((a, b) => b.active - a.active)[0];
  }

  /** `view.play` for a host add-on's windows (`AddonHost.play`, Niulang 0260): one of `among`, the asker's person's only. */
  private playAmong(asker: string, among: readonly string[], data: { walkthrough: string; step: number; item: string }): { delivered: number } {
    const a = this.clients.get(asker);
    if (!a?.actor) return { delivered: 0 };
    const person = a.actor.kind === "agent" ? a.actor.onBehalfOf : a.actor.id;
    // Someone signed in never plays into another person's window (Q0058); an agent that says no person: any here.
    const here = among.map((id) => this.clients.get(id)).filter((c): c is Client => c?.actor?.kind === "human" && (person ? c.actor.id === person : !this.signedIn(a)));
    let lead: Client | undefined = a;
    for (let k = 0; k < 5 && lead && !here.includes(lead); k++) lead = lead.follow ? this.clients.get(this.nowIn(lead.follow)) : undefined;
    const c = lead && here.includes(lead) ? lead : here.sort((x, y) => y.active - x.active)[0];
    if (!c) return { delivered: 0 };
    this.send(c, { event: "play", data: { ...data, by: a.actor } });
    return { delivered: 1 };
  }

  /** Run `fn` as if handling a message on `c` (its design is `this.design`). */
  private readonly configDir: string | undefined;
  private readonly python: PythonRunner;

  private as<T>(c: Client | { pinned: OpenDesign }, fn: () => T): T {
    return "pinned" in c ? this.context.run(c, fn) : callOf(() => this.standing(c)?.level === "owner", () => this.context.run(c, () => workFor(this.workOf(c), fn)));
  }

  /** By person key: the work going on for each signed-in person (jobs.ts), ended with their sign-in. */
  private readonly work = new Map<string, PersonWork>();
  private workOf(c: Client): PersonWork | undefined {
    if (c.room) return (c.work ??= new PersonWork(personBehind(c.actor) ?? "", c.room.person)); // ended with its answer
    if (!c.access?.device) return undefined;
    if (!c.work) {
      const person = this.standing(c)?.person;
      if (person === undefined) return undefined;
      const key = personKey(person);
      const id = this.gate?.store.personId(person);
      let work = this.work.get(key);
      // From no id to one (the app's own person, at their first phone link) is no other person.
      if (work) work.id ??= id;
      if (work && work.id !== id) this.endWork(key, work); // removed and invited again since
      if (!work || work.ended) this.work.set(key, (work = new PersonWork(person, id)));
      c.work = work;
    }
    return c.work;
  }
  private endWork(key: string, w: PersonWork): void {
    this.work.delete(key);
    this.jobs.endWork(w);
    this.code.left(w.person);
  }

  /** Whose what is kept under a connection's person is (Q0079): which person of the name, where people sign in. */
  private named(c: Client, person = c.actor ? personOf(c.actor) : ""): Named {
    if (!this.gate?.signIn) return { name: person };
    try {
      const n = this.gate.store.named(person);
      return n.id === "" && !c.access?.device ? { name: n.name } : n; // a program at this computer, for its own person
    } catch {
      return { name: person, id: "" }; // the list can't be read: nobody's
    }
  }


  /** `rpcUrl`: this session's WebSocket address, once known (for agents started as separate processes). */
  /** `parts`: part search options (the desktop app's OS keychain, D0101; tests: mock endpoints). */
  /** `addons`: add-ons from the host (D0224 §1, D0225), gated like the built-in ones. */
  constructor(roots: DesignRoots, opts: { configDir?: string; rpcUrl?: () => string | undefined; workspace?: string; parts?: Omit<PartSearchOptions, "configDir">; addons?: HostAddon[]; jobs?: JobRunner; kbWatch?: boolean; gate?: Gate; limits?: Limits; notices?: NoticeSink } = {}) {
    this.gate = opts.gate;
    this.safety = opts.gate?.safety ?? new SafetyStore(opts.configDir);
    this.limits = opts.limits;
    this.notices = opts.notices;
    if (opts.gate) opts.gate.onChange = () => this.endSignedOut();
    if (opts.gate) opts.gate.onAsking = (waiting) => this.broadcast("joinAsks", { waiting });
    this.kbFileListeners.push((path) => this.layoutEd.fileChanged(path)); // F2 (e17): layout.jsonl reloads after a conflict is decided
    this.roots = roots;
    this.kbFileListeners.push(this.reloadSchematic);
    this.workspace = opts.workspace;
    this.configDir = opts.configDir;
    this.askedStore = new AskedStore(opts.configDir ?? process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"));
    // Before the features are read: a host add-on's id must be known to them (ZHINU_FEATURES, the stored setting).
    for (const a of opts.addons ?? []) this.addHostAddon(a);
    this.features = new FeaturesHost({
      ...(opts.workspace ? { workspace: opts.workspace } : {}),
      ...(opts.configDir ? { configDir: opts.configDir } : {}),
      changed: (state, on, off) => {
        if (on.includes("layout")) this.seedTechnologies(state.source);
        this.loadAddons(off);
        for (const c of this.clients.values()) if (c.actor) this.send(c, { event: "features", data: this.featuresFor(c) });
        this.map.changed();
      },
      pendingChanged: (list) => this.broadcast("featuresPending", list),
    });
    if (this.features.isOn("layout")) this.seedTechnologies(this.features.state().source);
    const kb = opts.workspace;
    this.prefs = new PrefsStore(opts.configDir, () => {
      if (!kb || !isKb(kb)) return (id) => id;
      const index = cellIndex(kb); // read once for all the names
      return (id) => cellIdNow(kb, id, index);
    });
    // Computed traces' Python (D0503): Settings → Python come with each request (handlers' prefsOf).
    this.python = new PythonRunner({ configDir: opts.configDir ?? process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"), prefs: () => ({}) });
    this.explorerRoots = new ExplorerRootsStore(opts.configDir);
    this.forgetRemoved(); // from now on; one of several (Q0112): also whoever was removed while it slept
    this.commandUsage = new CommandUsageStore(opts.configDir);
    this.roles = new RolesStore(opts.configDir);
    this.voice = new VoiceHost(opts.configDir, opts.parts?.secretBox);
    this.consent = new ConsentStore(opts.configDir);
    this.parts = new PartSearchHost({ ...(opts.configDir ? { configDir: opts.configDir } : {}), ...opts.parts });
    // The chat agent joins in process, like any other client.
    this.chat = new ChatHost(memorySocket((ws) => this.connect(ws, { inProcess: true })), opts.rpcUrl ?? (() => undefined), opts.configDir);
    const whose = (person: string): Named => (this.gate?.signIn ? this.gate.store.named(person) : { name: person });
    this.chat.mayGo = (person, to, picture) => {
      if (to && !this.safety.agreed(whose(person), to.id) && !(picture !== undefined && this.consent.allowed(whose(person), "images", picture))) throw needsAiOk(to);
    };
    this.safety.onChange.add(this.safetyChanged);
    this.chat.idOf = (person) => (this.gate?.signIn ? rightsOf(this.gate.store.named(person)) : undefined);
    // …with the rights of the person whose window it answers (Q0079), never the server's own: its connection carries
    // the window's sign-in, so each call is held to that person's level and limits, and ends when they are signed out.
    this.chat.socketFor = (win, now) => memorySocket((ws) => {
      const c = this.at(win);
      if (!c) return this.endAnswer(now, ENDED.place), this.refuse(ws);
      this.connect(ws, { inProcess: true, ...(c.access ? { access: c.access } : {}) });
    });
    this.chat.dropped = (win, chat) => {
      this.ai.forget(chat);
      // Whatever ended it: what it had said is saved and said now, not when the AI has noticed.
      const t = this.turns.of(win);
      if (t) this.over(t, ENDED.ai);
      if (win !== this.handsOn) this.letGo(win);
    };
    // Notifications (Q0260): only for people who sign in. The window may be away, its chat still known by the answer.
    if (this.notices) {
      const told = (this.answerNews = answersTold(this.notices));
      this.chat.asked = ({ window, person, ai }) => {
        const t = this.turns.of(window), c = this.at(window), cell = c && this.ownHome(c)?.cell;
        told.asks(t?.who ?? this.gate?.store.personId(person), ai, { chat: t?.chat.id ?? this.chatCurrent.get(window)?.id, cell: typeof cell === "string" ? cell : undefined });
      };
    }
    this.connected = new ConnectHost({
      person: (link) => (this.gate?.signIn && this.gate.store.isComputer(link) ? this.gate.standing({ via: "key", device: link })?.person : undefined),
      offered: connectFor(),
      claude: connectClaudeFor(),
      off: (link) => this.gate?.store.offOn(link) ?? [],
      hands: () => !!setupFile(),
      rooms: () => this.features.on().has("rooms"),
      has: (person) => !!this.gate?.store.programs(person).some((p) => p.computer),
      changed: (person) => {
        for (const c of this.clients.values()) if (!c.info.inProcess && c.actor?.kind === "human" && samePerson(c.actor.id, person)) {
          this.send(c, { event: "ai", data: null });
          // Whether it can answer in a room is another thing now (Q0570).
          if (this.rooms) this.send(c, { event: "rooms", data: { room: "" } });
        }
      },
    });
    this.ai = new AiHost({
      connect: this.connected,
      mayGo: (person, to) => this.chat.mayGo(person, to),
      configDir: opts.configDir ?? process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"),
      box: opts.parts?.secretBox,
      window: (id) => {
        // A chat's calls are made as the window it was asked in, with that device's own keys, until the answer is over (Q0250).
        const c = this.at(this.chat.placeOf(id) ?? id), now = c && this.standing(c);
        const person = now?.person ?? (c?.actor?.kind === "human" ? c.actor.id : undefined);
        const browser = c?.access?.via === "device" && !c.access.device?.startsWith("app-"), may = browser && !!this.gate?.store.mayAnswer(c.access!.device!);
        return c && now && person !== undefined && !c.info.inProcess ? { id, person, level: now.level, device: c.access?.device, browser: may, newBrowser: browser && !may, who: this.gate?.signIn ? this.named(c, person) : undefined } : undefined;
      },
      lost: (id) => id.startsWith(CHAT_OF) && !this.at(this.chat.placeOf(id) ?? ""),
      people: () => {
        // Without sign-in the list says nothing about who is here; the app's own window isn't on it (store.ts).
        if (!this.gate?.signIn) return undefined;
        try {
          const list = this.gate.store.people(), app = this.gate.store.appPerson;
          return app && !list.some((p) => samePerson(p.name, app)) ? [...list, { name: app, level: "owner" as const }] : list;
        } catch {
          return undefined; // a list that can't be read: nobody is taken off it
        }
      },
      removed: (person, id) => !!this.gate?.store.wasRemoved(person, id),
      computer: () => this.chat.computer(),
      changed: (person) => {
        for (const c of this.clients.values()) if (!c.info.inProcess && c.actor?.kind === "human" && (person === undefined || samePerson(c.actor.id, person) || this.standing(c)?.level === "owner")) this.send(c, { event: "ai", data: null });
        this.rooms?.aisChanged();
      },
      host: this.gate?.server && new URL(this.gate.server.origin).hostname,
    });
    this.ai.placeOf = (device) => {
      const d = this.gate?.store.byDevice(device);
      return d && personKey(d.person);
    };
    this.chat.routeOf = (win, chat, ai) => this.ai.route(win, chat, ai);
    this.chat.whyNone = (win, ai) => this.ai.whyNone(win, ai);
    this.chat.programsFor = (win) => this.isOwner(win);
    this.chat.onServer = !!this.gate?.server;
    this.rpcUrl = opts.rpcUrl ?? (() => undefined);
    this.map = new SessionMapHost(() => this.mapFacts(), (id, event, data) => {
      const c = this.clients.get(id);
      if (c) this.send(c, { event, data });
    }, (id) => this.at(id)?.app);
    // Heavy jobs in worker processes (D0251): everyone sees what runs; the map shows them.
    this.jobs = opts.jobs ?? defaultJobs;
    let jobsTimer: ReturnType<typeof setTimeout> | undefined;
    this.offJobs = this.jobs.onChange(() => {
      this.map.changed();
      // Progress can come often: at most every 200 ms.
      jobsTimer ??= setTimeout(() => {
        jobsTimer = undefined;
        this.broadcast("jobs", { jobs: this.jobs.list(), workers: this.jobs.workerInfo() });
      }, 200);
    });
    // Unit context from traveler scans (D0070): to the person's views, and into their chat agent's system context.
    this.unit = new UnitContextHost(() => this.allDesigns(), opts.configDir);
    this.unit.onChange = (who, ctx) => {
      for (const c of this.clients.values()) if (c.actor?.kind === "human" && c.actor.id === who) this.send(c, { event: "unit", data: ctx });
    };
    // The unit on the bench, then what each add-on that is on says this person has open (D0259).
    // Then the person's other chat windows (D0290): app, what's open, working or not, last question.
    // Items, sketches, features, mates changed by anyone (Niulang D0052): every window hears it ("kbChanged").
    if (opts.workspace && opts.kbWatch !== false) this.offKbWatch = watchKb(opts.workspace, (c) => { this.keepIds(); const told = withoutOwnCaptures(c); if (told) this.broadcast("kbChanged", told); }, { onDrawing: () => this.keepIds(), onError: (e) => console.warn(`Not watching the workspace for item changes: ${e.message}`) });
    // Claude Code in the chat (Qixi Q0015): it works in the knowledge base, starts in the person's mode, and its
    // permission cards go to every window of the person that shows the same chat.
    this.chat.kb = () => (this.workspace && isKb(this.workspace) ? this.workspace : undefined);
    this.chat.defaultMode = (who) => this.prefs.get(who).claudeCodeMode ?? CLAUDE_CODE_MODE_DEFAULT;
    this.chat.fanOut = (from, e, emit) => {
      emit(e);
      for (const c of this.sameChat(from)) if (c.id !== from) this.send(c, { event: "chat", data: e });
    };
    this.chat.windowsOf = (id) => this.sameChat(id).map((c) => c.id);
    this.chat.toWindow = (id, e) => {
      const c = this.clients.get(id);
      if (c) this.send(c, { event: "chat", data: e });
    };
    this.chat.onWaiting = () => this.map.changed();
    this.chat.contextFor = (who, win) => {
      const parts: [string, string | undefined][] = [
        ["this knowledge base's rules", this.agentRules(!this.isOwner(win))],
        ["the unit on the bench", this.unit.prompt(who)],
        ...this.hostOn().map((a): [string, string | undefined] => [`what is open in ${a.manifest.name}`, a.context?.(who, win)]),
        ["the person's other windows", windowsContext(this.chatWindows(who, win))],
      ];
      return parts.flatMap(([about, text]) => (text ? [{ about, text }] : []));
    };
    this.loadAddons([]);
  }

  /** The knowledge base's rules for agents (Qixi Q0005): AGENTS.md, the open cell's project's AGENTS.md, AGENTS.local.md. */
  private agentRules(shared: boolean): string | undefined {
    if (!this.workspace) return undefined;
    try {
      const dir = this.design ? designDir(this.workspace, this.design.id) : undefined;
      return agentRulesText(this.workspace, dir ? cellHomeOf(this.workspace, dir) : undefined, { shared });
    } catch {
      return undefined;
    }
  }

  /**
   * The knowledge base's `technologies/` (D0449), when the layout add-on is on by a setting someone made (the
   * workspace's, the person's, $ZHINU_FEATURES): seeded once with copies of the shipped technologies, and files from
   * the old `common/technologies/` moved in. Not when it is on only because this is a source checkout or because its
   * data was found: seeded files would then turn Layout on by detection in an installed copy (D0127). Never fatal: the
   * shipped ones work anyway.
   */
  private seedTechnologies(source: FeaturesState["source"]): void {
    if (!this.workspace || !seedsOnItsOwn(source)) return;
    try {
      const line = technologiesLine(ensureTechnologies(this.workspace));
      if (line) console.log(`Zhinü: technologies: ${line}`);
    } catch (e) {
      console.warn(`Zhinü: couldn't set up the workspace's technologies/ folder: ${(e as Error).message}`);
    }
  }

  /**
   * Check one host add-on and make it like a built-in one (D0225): its manifest in the registry, its handlers
   * a factory built while it is on, its tools tagged with its id. Refused (thrown) if it would take a core
   * method, another module's method or tool name, or lists a method it has no handler for.
   */
  private addHostAddon(a: HostAddon) {
    const m = a.manifest;
    registerAddonModule(m, a.onFromSource === false ? { onFromSource: false } : {});
    // Add-ons inside this one (D0297, Niulang D0048): in the registry too, owning some of its methods and tools.
    const subs = (a.addons ?? []).map((x) => (registerAddonModule(x, { inside: m.id, ...(a.onFromSource === false ? { onFromSource: false } : {}) }), x.id));
    const own = new Set([m.id, ...subs]);
    const built = a.handlers(this.workspace ?? "", { on: () => this.features.on(), editCell: (dir, commands, actor, why) => this.editCellFor(dir, commands, actor, why), play: (asker, among, data) => this.playAmong(asker, among, data) });
    for (const name of Object.keys(built)) {
      if (name in this.handlers) throw new Error(`Add-on ${m.id}: ${name} is one of the session's own methods`);
      if (!own.has(moduleOfMethod(name)?.id ?? "")) throw new Error(`Add-on ${m.id}: its manifest doesn't list ${name}`);
    }
    for (const x of [m, ...(a.addons ?? [])]) for (const p of x.methods) if (!p.endsWith(".") && !built[p]) throw new Error(`Add-on ${x.id}: no handler for ${p}`);
    const taken = new Set([...TOOLS.map((t) => t.name), ...this.hostAddons.flatMap((x) => x.tools.map((t) => t.name))]);
    const tools = (a.tools ?? []).map((t) => {
      if (taken.has(t.name)) throw new Error(`Add-on ${m.id}: tool name ${t.name} is taken`);
      return { ...t, module: t.module && own.has(t.module) ? t.module : m.id };
    });
    for (const [k, cap] of Object.entries(a.capabilities ?? {})) this.hostCaps[k] = cap;
    const wrap = (fn: HostAddonHandler) => (params: unknown, client: Client & { actor: Actor }) => {
      if (!this.workspace) throw new Error(`${m.name} works on the knowledge base, and this server has none`);
      const design = this.designIdOf(client);
      // The add-on may have changed what the window shows (Niulang's view.set): a chat it carries over to the new item
      // is remembered there (D0447 review fix 5), as design.open does for a design.
      const after = <T,>(r: T): T => {
        if (this.chatCurrent.has(client.id)) void Promise.resolve(r).then(() => this.currentChat(client), () => undefined);
        return r;
      };
      return after(fn(params as never, {
        workspace: this.workspace,
        actor: client.actor,
        agentEdits: this.agentEdits(client.actor),
        ...(design ? { design } : {}),
        connection: client.id,
        whose: this.whose(client),
        ...(client.room ? { writes: (file: string) => { this.stillAnswers(client); this.takeCellAt(client, cellFolderOf(file)); } } : {}),
        emit: (event, data) => {
          if (!m.events.includes(event)) throw new Error(`Add-on ${m.id}: ${event} isn't one of its events`);
          this.broadcast(event as keyof Events, data as never);
        },
      }));
    };
    this.addonFactories[m.id] = () => Object.fromEntries(Object.entries(built).map(([k, fn]) => [k, wrap(fn)]));
    this.hostAddons.push({ ...a, tools });
  }

  /** Signed in with a device or a program's token: the server says who it is (Q0058). */
  private signedIn(c: Client): boolean {
    return !!c.access && c.access.via !== "open";
  }

  /** Who is behind a connection, to compare (host-addon.ts): goes by the person and their agent's key, as rooms do. */
  private whose(c: Client & { actor: Actor }): string {
    const person = this.standing(c)?.person ?? personBehind(c.actor), whom = person === undefined ? `connection ${c.id}` : `person ${personKey(person)}`;
    if (c.actor.kind !== "agent") return whom;
    if (c.room) return `${whom}, agent ${c.actor.id}`; // for each who asks it there another one (Q0572)
    const program = programName(c.actor, c.info.inProcess, undefined);
    return `${whom}, agent ${c.access?.via === "key" ? c.access.device : c.info.inProcess ? "chat" : program}`;
  }

  /** What a connection may do now; undefined: nothing any more (its device was removed or its time is over). */
  private standing(c: { access?: Access; actor?: Actor | undefined; info?: { inProcess?: boolean }; room?: Client["room"] }): Standing | undefined {
    if (c.room) return !this.gate?.signIn ? { level: "editor" } : c.room.person === undefined ? undefined : this.gate.forPerson(c.room.person);
    const now = c.access && this.gate ? this.gate.standing(c.access) : c.access?.device ? undefined : { level: "owner" as const };
    if (!now || !("keeps" in now) || (c.actor?.kind === "human" && !c.info?.inProcess)) return now;
    // What whoever owns a knowledge base may do beyond an editor is for them, not for an agent that works with their sign-in (Q0140).
    const { keeps: _keeps, ...rest } = now;
    return rest;
  }

  /** Where the file of the add-ons is on the server's disk is for whoever may open it. */
  private featuresFor(c: Client) {
    const { file, ...state } = this.features.state();
    return this.standing(c)?.level === "owner" && file !== undefined ? { ...state, file } : state;
  }

  /** Whether a window is an owner's now (this computer's own is; one that is gone isn't). */
  private isOwner(window: string): boolean {
    const c = this.at(window);
    return !!c && this.standing(c)?.level === "owner";
  }

  /** The `ai.*` methods, by the host that is there when they are called (the handlers are made before it). */
  private aiMethods(): { [M in keyof AiMethods]: Handler<M> } {
    const names: (keyof AiMethods)[] = ["ai.state", "ai.offered", "ai.key.save", "ai.key.remove", "ai.model.save", "ai.model.remove", "ai.model.limits", "ai.person", "ai.more", "ai.off", "ai.mine", "ai.choose", "ai.own.set", "ai.own.remove", "ai.ask"];
    return Object.fromEntries(names.map((m) => [m, (p: unknown, c: Client & { actor: Actor }) => (this.aiHandlers ??= this.ai.handlers())[m](p as never, c)])) as never;
  }
  private aiHandlers: ReturnType<AiHost["handlers"]> | undefined;

  /** What the Server page shows (server-page.ts). */
  private serverPage(): ServerPage {
    return (this.page ??= new ServerPage({
      kb: this.workspace,
      people: () => {
        const l = this.gate?.store.everybody();
        return (l?.people ?? []).map((p) => {
          const seen = l!.devices.filter((d) => samePerson(d.person, p.name)).map((d) => d.lastSeen).sort().at(-1);
          return { name: p.name, level: p.level, ...(seen ? { lastSeen: seen } : {}) };
        });
      },
      here: (person) => [...this.clients.values()].some((c) => !c.info.inProcess && c.actor?.kind === "human" && samePerson(c.actor.id, person)),
      ai: () => this.ai.state(),
      jobs: () => this.jobs.list(),
      stopJob: (id, by) => void this.jobs.cancel(id, by),
      live: () => this.code.working(),
      stopLive: (id) => this.code.stopRun(id),
      backups: () => {
        const dir = this.gate?.signIn ? backupFolder() : undefined;
        return dir ? backupsState(dir) : undefined;
      },
      floor: () => this.limits?.floor,
      niulangOff: () => this.hostAddons.some((a) => a.manifest.id === "niulang") && !this.features.isOn("niulang"),
      keysLeft: () => !!this.gate?.store.keysLeft(),
    }));
  }
  private page: ServerPage | undefined;

  /** The person the call being answered is for. */
  private askingPerson(): string | undefined {
    const c = this.context.getStore();
    return c && "actor" in c ? personBehind(c.actor) : undefined;
  }

  /** A connection that may not be: closed before it says anything. */
  private refuse(ws: ServerSocket): void {
    queueMicrotask(() => ws.close?.());
  }

  /** The call being answered is an owner's own (or nobody signed in, or Qixi's own work); an editor's or viewer's isn't. */
  private ownersCall(): boolean {
    const c = this.context.getStore();
    return !(c && "access" in c) || this.standing(c)?.level === "owner";
  }

  /**
   * Settings → Python of the person a call is for. Their "run agents' scripts uncontained" holds only while everyone
   * who can write here is an owner: an editor's script in a shared plot runs when the owner opens it (batch 43 rs).
   */
  private pythonPrefs(a: Actor): PythonPrefs {
    let prefs: PythonPrefs = {};
    try {
      prefs = this.prefs.get(personOf(a)).python ?? {};
    } catch {
      // An agent acting for nobody: the defaults.
    }
    return prefs.allowUncontained && this.hasEditors() ? { ...prefs, allowUncontained: false } : prefs;
  }

  private hasEditors(): boolean {
    if (!this.gate) return false;
    if (this.limits) return true;
    try {
      return this.gate.store.list().people.some((p) => p.level === "editor");
    } catch {
      return true; // a list that can't be read
    }
  }

  /** The person the limits hold for (Q0059): anyone signed in who isn't an owner, and the agents working for them. */
  private limited(c: Client): string | undefined {
    const now = this.limits && (c.access?.device || c.room) ? this.standing(c) : undefined;
    return now && now.level !== "owner" ? now.person : undefined;
  }

  /** When a device was last here is also when its connection ended (the list says the day). Not a program's: Qixi ends idle ones itself, and the gate counts each call. */
  private seenNow(c: Client): void {
    try {
      if (c.access?.device && c.access.via !== "key" && !c.info.inProcess) this.gate?.store.seen(c.access.device);
    } catch {
      /* a list that can't be written: said where it is read */
    }
  }

  /** An owner no more: what runs with an owner's rights (Claude Code here, this computer's own model) ends now, and the chat the window shows may be one only owners see. */
  private lowered(c: Client): void {
    c.owned = false;
    this.endAnswer(c.id, ENDED.role);
    this.chatConv.delete(c.id);
    this.chatCurrent.delete(c.id); this.chatShown.delete(c.id);
    this.chatFocusSent.delete(c.id);
  }

  /** Ids of removed people whose last cells and folders are gone already; undefined until the list could be read. */
  private forgotten: Set<string> | undefined;
  /** Whoever was removed since the last look, on the page or in the terminal: their settings are in this server's memory too. */
  private forgetRemoved(): void {
    if (!this.gate) return;
    try {
      // One of several isn't told the names of strangers (behind-front.ts): of such a one it hears the name, and forgets them, when somebody here gets it.
      const gone = this.gate.store.removed().filter((x) => x.name);
      // Those from before this server started: the program that removed them did it. Not so for one of several, which may have slept then: it
      // keeps a list. None yet: whose name somebody has again keeps what is there, for it may be theirs.
      const file = this.gate.store.several ? join(this.configDir ?? process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"), "people-forgotten.json") : undefined;
      if (file && !this.forgotten) this.forgotten = forgottenIn(file) ?? new Set(gone.filter((x) => this.gate!.store.personId(x.name) !== undefined).map((x) => x.id));
      const news = file && (!existsSync(file) || gone.some((x) => !this.forgotten!.has(x.id)));
      for (const p of this.forgotten ? gone.filter((x) => !this.forgotten!.has(x.id)) : []) {
        for (const k of [...this.lastOf.keys()]) if (samePerson(k, p.name)) this.lastOf.delete(k);
        forgetPerson(p.name, { prefs: this.prefs, explorerRoots: this.explorerRoots });
      }
      this.forgotten = new Set(gone.map((x) => x.id));
      if (file && news) keepForgotten(file, this.forgotten);
    } catch (e) {
      console.error(`Qixi: couldn't drop the last cells of people who were removed: ${(e as Error).message}`);
    }
  }

  /** Close the connections of devices that may not be here any more (Q0058). */
  private endSignedOut(): void {
    for (const c of [...this.clients.values()]) {
      if (!c.access?.device) continue;
      this.seenNow(c); // a window that stays open is used, however long nobody loads it again (Q0290)
      const now = this.standing(c);
      if (!now) c.ws.close?.();
      else if (now.level === "owner") c.owned = true;
      else if (c.owned) {
        this.lowered(c);
      }
    }
    // An answer that goes on without its page is its person's still: signed out, removed, or another level, and it ends (Q0250).
    for (const [id, a] of [...this.away]) {
      const now = this.standing(a.client);
      if (!now) this.endAnswer(this.nowIn(id), ENDED.signedOut);
      else if (a.to === undefined && now.level !== a.level) this.endAnswer(id, ENDED.role);
    }
    this.sharedLab?.refresh();
    this.rooms?.peopleChanged();
    try {
      for (const [key, w] of [...this.work]) {
        const id = this.gate?.store.personId(w.person);
        w.id ??= id;
        if (this.gate?.store.signedIn(w.person) && (id === undefined || id === w.id)) continue;
        this.endWork(key, w);
      }
    } catch (e) {
      console.error(`Qixi: couldn't end what people who left had going on: ${(e as Error).message}`);
    }
    this.forgetRemoved();
    this.connected.look();
    try {
      this.ai.prune((id) => !!this.gate?.store.byDevice(id));
    } catch (e) {
      console.error(`Qixi: couldn't take the AIs of people who left away: ${(e as Error).message}`);
    }
  }

  /** The level a method needs, by the session's table or its host add-on's; a method listed in neither: the owner. */
  private accessFor(method: string, params: unknown): AccessLevel {
    const own = (METHOD_ACCESS as Record<string, AccessLevel>)[method];
    if (own) return own;
    const id = moduleOfMethod(method)?.id;
    return this.hostAddons.find((a) => a.manifest.id === id || a.addons?.some((x) => x.id === id))?.access?.(method, params) ?? "owner";
  }

  /** Every call, whoever makes it (a message, an agent's or add-on's tool): refused unless this person may (Q0058). */
  /** Its person hasn't said yet that this browser is theirs (Q0117), nor the one in which this program's key was made. */
  private isNew(c: Client): boolean {
    const a = c.access;
    return !!this.gate?.signIn && !!a?.device && (a.via === "device" || a.via === "key") && !a.device.startsWith("app-") && this.gate.store.unconfirmed(a.device);
  }
  private checkAccess(client: Client, method: string, params: unknown): void {
    const now = this.standing(client);
    if (!now) {
      setImmediate(() => client.ws.close?.());
      throw new Error("You're signed out of this Qixi. Ask the server admin for a new link");
    }
    this.atWork(client);
    this.placeKnown(client);
    if (this.isNew(client)) {
      const w = { name: now.person ?? "", person: this.gate!.store.personId(now.person ?? "") };
      checkNewBrowser(method, (params ?? {}) as Record<string, unknown>, { ownAgents: agentGoesTo(w, true).id, ownCard: (id) => this.chat.cardOfOwn(id, client.id) }, client.access?.via === "key");
    }
    if (this.gate?.signIn) this.notOthersChats(client, now.person ?? "", method, (params ?? {}) as Record<string, unknown>);
    if (client.nowhere !== undefined && (this.accessFor(method, params) !== "viewer" || actsAsViewer(method))) throw new Error(client.nowhere);
    if (now.level === "owner") return;
    const needs = this.accessFor(method, params), p = (params ?? {}) as Record<string, unknown>;
    if (now.paused && (needs !== "viewer" || NOT_WHILE_PAUSED.has(method))) throw new AccessRefusal(PAUSED);
    // Whoever owns this knowledge base (Q0140): held to all an editor is, and to more.
    const keeps = needs === "owner" && now.keeps === true && now.level === "editor" && keeperMay(method);
    if (!keeps && !accessAllows(now.level, needs)) throw new AccessRefusal(accessRefusal(now.level, needs, now.keeps ? "they own it" : needs === "owner" && this.gate?.store.several && keeperMay(method) ? "its owner does" : undefined));
    if (needs === "editor" || keeps) {
      checkEditorParams(p, method);
      // Nothing more is written on a full disk; what ends a job still goes.
      const full = STOPS.has(method) ? undefined : this.limits?.full(now.person ?? "");
      if (full) throw new Error(`Not done: ${full}`);
    }
    if (CHAT_WRITES.has(method)) {
      const full = this.limits?.full(now.person ?? "");
      if (full) throw new Error(`Not sent: ${full}`);
    }
    const guard = GUARDS[method as keyof Methods];
    if (guard) this.as(client, () => guard(p, this.guardContext(now.person ?? "", now.keeps)));
    if (keeps) this.as(client, () => checkKeeper(method, p, this.guardContext(now.person ?? "", true), this.workspace));
  }

  /** Refuses a file with someone else's chat, whichever method would read it, an owner's call too (Q0079). */
  private notOthersChats(client: Client, person: string, method: string, p: Record<string, unknown>): void {
    if (!this.workspace) return;
    const ask = (root: string, path: string) => {
      const rel = this.as(client, () => this.guardContext(person).kbPath(root, path));
      if (rel !== undefined && chatFilesOf(this.workspace!, this.named(client, person))(rel)) throw new Error(NOT_YOUR_CHAT);
    };
    const onDisk = (dir: unknown, path: unknown) => {
      let rel: string;
      try {
        rel = relative(realpathSync(this.workspace!), realpathSync(insideDir(openableDir(String(dir)), String(path ?? ""))));
      } catch {
        return; // the method itself says what is wrong with it
      }
      if (!rel.startsWith("..") && !isAbsolute(rel)) ask("kb", rel.split(sep).join("/"));
    };
    if (/^files\.(read|readBytes|text|write|writePlotView)$/.test(method)) ask(String(p["root"]), String(p["path"] ?? ""));
    else if (/^folder\.(read|readBytes)$/.test(method)) onDisk(p["dir"], p["path"]);
    else if (method.startsWith("plot.") && (p["fileId"] ?? p["file"]) !== undefined) {
      const id = String(p["fileId"] ?? p["file"]), m = /^(disk|folder):([^:]+):(.+)$/.exec(id);
      if (!m) ask("kb", id);
      else if (m[1] === "disk") ask(m[2]!, m[3]!);
      else onDisk(decodeURIComponent(m[2]!), m[3]!);
    }
  }

  /** A trace this person kept from a scope that not everybody sees (Q0116). */
  private ownCapture(person: string, rel: string): boolean {
    const id = this.gate?.store.personId(person);
    return id !== undefined && dirname(rel) === capturesOf(id) && /^[\w-][\w.-]*$/.test(basename(rel));
  }

  /** Where this connection's person keeps what only they see; undefined: nobody signs in, so nothing here is one person's. */
  private hidesCaptures(c: Client): { mine: string | undefined } | undefined {
    if (!this.gate?.signIn) return undefined;
    if (c.room) return { mine: undefined }; // others read what it answers: nobody's own there, its person's neither (Q0572)
    const person = this.standing(c)?.person, id = person === undefined ? undefined : this.gate.store.personId(person);
    return { mine: id === undefined ? undefined : capturesOf(id) };
  }
  /** The knowledge base, and what in it isn't for this connection's person (Q0116): others' own captures, for the owner neither. */
  private async kbSeenBy(c: Client) {
    const kb = await openZhinuKb(this.workspace!), hides = this.hidesCaptures(c);
    return { kb, hides, gone: hides ? othersCaptures(kb.index, hides.mine) : new Set<string>() };
  }

  private guardContext(person: string, keeps = false): GuardContext {
    return {
      person, keeps,
      kbPath: (root, path) => {
        if (!this.workspace || !["design", "kb", "workspace"].includes(root)) return undefined;
        const full = this.folderPath(root as "design" | "kb" | "workspace", kbPathOf(path) ?? path);
        // Links resolved (of the folder it would be in, for a file that isn't there yet).
        let at = full, rest = "";
        for (;;) {
          try {
            const rel = relative(realpathSync(this.workspace), join(realpathSync(at), rest)).split(sep).join("/");
            return rel.startsWith("..") || isAbsolute(rel) ? undefined : rel;
          } catch {
            const up = dirname(at);
            if (up === at) return undefined;
            rest = join(basename(at), rest);
            at = up;
          }
        }
      },
      jobBy: (id) => this.jobs.get(id)?.by,
      own: (rel) => this.ownCapture(person, rel),
    };
  }

  /** Whether a connection may hear an event (Q0058): the owner every one, the others those listed for their level. */
  private hears(c: Client, event: string): boolean {
    if (!c.access) return true;
    const now = this.standing(c);
    if (now?.looks && OF_ITS_PEOPLE.has(event)) return false;
    return !!now && (accessAllows(now.level, (EVENT_ACCESS as Record<string, AccessLevel>)[event] ?? "owner"));
  }

  /** The handler for a method, if this connection may call it now (add-on on, D0127; role, D0069). */
  private handlerFor(client: Client, called: string, given: unknown): Handler<keyof Methods> {
    if (this.workspace) refuseNewerKb(this.workspace); // another, newer Qixi took it over meanwhile (Q0111)
    const method = canonicalMethod(called); // old names (D0472)
    // An old name of a cell becomes its id here, for every call (Qixi Q0084); no handler translates.
    const params = this.namesNow(method, given);
    // Add-ons that are off (D0127): their methods are absent; the refusal says which add-on to turn on.
    const allowed = methodAllowed(method, this.features.on());
    if (!allowed.ok) throw new Error(allowed.message);
    const h = (this.handlers as Record<string, Handler<keyof Methods>>)[method] ?? (this.addon as Record<string, Handler<keyof Methods>>)[method];
    if (!h) throw new Error(`Unknown method ${method}`);
    if (client.room) {
      const not = client.room.signal.aborted ? "This answer was stopped" : (client.room.work.not() ?? refusedInRoom(method, params));
      if (not !== undefined) throw new Error(not);
    }
    // Only me, with its person's No to tools there (Q0572, row 3). What an answer asks before it begins stays.
    if (client.ofChat !== undefined && !BEFORE_ANSWER.has(method) && this.wordsAlone(client)) throw new Error(NO_TOOLS_ALONE);
    this.checkAccess(client, method, params);
    if (client.room && takesCell(method)) this.takeCell(client, method, params);
    // Its person's window may be anywhere, and another program of theirs may work there.
    if (client.designId === undefined && changesOpenCell(method, params) && this.oneOfSeveral(client)) throw new Error(OWN_CELL_FIRST);
    // Session methods that change designs outside dispatch are held to the role too (D0069).
    const cap = METHOD_CAPABILITIES[method] ?? this.hostCaps[method];
    const role = client.actor?.role ?? DEFAULT_ROLE;
    if (cap && !roleAllows(role, cap)) throw new Error(refusalMessage(role, method, cap));
    if (client.room) return (_given, c) => answering.run(() => this.stillAnswers(client), () => h(params as never, c));
    return params === given ? h : (_given, c) => h(params as never, c);
  }

  /** Throws once an answer in a room is over, was stopped or may no longer change designs: asked again right before each write. */
  private stillAnswers(c: Client): void {
    const not = c.room!.signal.aborted || !this.clients.has(c.id) ? "This answer was stopped" : c.room!.work.not();
    if (not !== undefined) throw new Error(`${not}. Nothing more was changed`);
  }

  /** Whether this AI of a person's own chat has words alone there. */
  private wordsAlone(c: Client): boolean {
    const ai = c.ofChat === undefined ? undefined : this.chat.aiOfAgent(c.ofChat), w = this.chatWindowOf(c);
    return !!ai && w.actor?.kind === "human" && !this.sharedRooms().toolsAlone(w.id, aiIdOf(ai));
  }

  private namesNow<T>(method: string, params: T): T {
    return this.workspace && isKb(this.workspace) ? cellNamesNow(this.workspace, method, params) : params;
  }

  /** Today's id for any name of a cell (Qixi Q0084); a KiCad file not kept yet, or a name of no cell, as it is. */
  private oldName(id: string, index = this.cellsNow()): string {
    const c = index.length ? cellOfOldLink(this.workspace!, id, index) : undefined;
    return c ? cellIdOfEntry(c, index) : id;
  }
  private idNow(id: string, index = this.cellsNow()): string {
    return index.length ? cellIdNow(this.workspace!, id, index) : id;
  }
  /**
   * The knowledge base's cells (none in a folder that isn't one). It looks at every cell's time stamps, so a call reads
   * it once and passes it on, never once per cell (batch 52); the next call looks again and sees what was changed outside.
   */
  private cellsNow(): CellEntry[] {
    return this.workspace && isKb(this.workspace) ? cellIndex(this.workspace) : [];
  }

  /**
   * The open cells keep the id their folder has now (Qixi Q0084). It changes when a KiCad file is saved for the first
   * time (it becomes a cell), when a README's id is changed, or when a folder copied by hand carries the same id.
   */
  private keepIds(): void {
    const ws = this.workspace;
    if (!ws || !this.opened.size || !isKb(ws)) return;
    const index = cellIndex(ws), all = [...this.opened.values()];
    for (const od of all) {
      this.nowACell(od, index);
      const was = od.apart, now = this.look(od, index);
      if (!now && od.unreadable !== undefined) {
        od.unreadable = undefined; // as they were again (a merge given up): a save goes there, and the next time is said again
        if (!od.unsavedIn) this.sayNote(od);
      }
      if (now === "edited" && !unsavedOf(od.engine) && drawingOnDisk(join(ws, od.cellDir!)) !== od.unreadable) {
        od.apart = undefined; // nothing here that isn't there: it is read again
        this.readAgainSoon(od);
        continue;
      }
      if (now === "edited" && was !== "edited") this.flushOne(od); // kept apart and said now, not at the next change
      if (now && now !== was && od.unsavedIn) this.toDesign(od.design.id, "saveProblem", { designId: od.design.id, text: this.saveNote(od)! });
    }
    // Not saved into its folder, and its id opens what is in the knowledge base: it gives the id up, to a name that is no cell's.
    for (const od of all) {
      if (!od.apart || !index.some((c) => cellIdOfEntry(c, index) === od.design.id)) continue;
      const name = `${od.cellDir} (kept apart)`;
      let to = name;
      for (let n = 2; this.opened.has(to); n++) to = `${name} ${n}`;
      this.renameOpen(od, to);
    }
    for (const od of all) {
      if (od.apart) continue;
      const now = od.cellDir && cellIdAt(ws, od.cellDir, index);
      if (!now) continue;
      if (now !== od.design.id && !this.opened.has(now)) this.renameOpen(od, now);
      if (od.unsavedIn && !od.saveTimer && !od.failed) this.scheduleSave(od); // back where it was
    }
  }

  /**
   * May an open cell be saved into its folder (Qixi Q0084)? Undefined: yes. In any doubt it isn't, and its changes are kept apart.
   * A folder moved or renamed outside Qixi is followed: when its own is gone, exactly one README says its id, that id was
   * this cell's alone, the schematic there is the one last read or saved, and no other open cell is in that folder.
   */
  private look(od: OpenDesign, index?: CellEntry[]): Apart | undefined {
    const ws = this.workspace;
    if (!ws || !od.cellDir) return (od.apart = undefined);
    if (!isKb(ws)) return (od.apart = existsSync(join(ws, od.cellDir)) ? undefined : "gone"); // the whole knowledge base is gone
    return (od.apart = this.lookAt(od, od.cellDir, index ?? cellIndex(ws)));
  }
  private lookAt(od: OpenDesign, dir: string, index: CellEntry[]): Apart | undefined {
    const ws = this.workspace!, others = [...this.opened.values()].filter((o) => o !== od);
    const written = (d: string) => { const id = cellFrontMatter(ws, d)?.id; return typeof id === "string" && id ? id : undefined; };
    const saying = (id: string) => index.filter((c) => c.id === id);
    if (!existsSync(join(ws, dir))) {
      const [to, ...more] = od.writtenId ? saying(od.writtenId) : [];
      if (!to || more.length || written(to.dir) !== od.writtenId || others.some((o) => o.cellDir === to.dir) || drawingOnDisk(join(ws, to.dir)) !== od.onDisk) return "gone";
      this.place(od, to.dir);
      return undefined;
    }
    const says = written(dir);
    if (od.writtenId && says !== od.writtenId) {
      // Another id in its own folder: the same cell renamed in place, unless the old id is elsewhere, the folder was away, or
      // the schematic isn't the one last read or saved: another cell was put there in one go (a script, a git pull).
      if (says ? od.apart || drawingOnDisk(join(ws, dir)) !== od.onDisk || saying(od.writtenId).some((c) => c.dir !== dir) : saying(od.writtenId).some((c) => c.dir !== dir)) return "other";
      if (!says && od.apart) return "waiting";
    }
    // Kept apart because its files were changed: that stays the reason when somebody opens what is there, and after they leave.
    if (od.apart === "edited" && unsavedOf(od.engine) && drawingOnDisk(join(ws, dir)) !== od.onDisk) return "edited";
    if (others.some((o) => o.cellDir === dir && !o.apart)) return "taken";
    if (drawingOnDisk(join(ws, dir)) !== od.onDisk) return od.apart && od.apart !== "edited" ? "changed" : "edited";
    if (says || !od.writtenId) od.writtenId = says && saying(says).length === 1 ? says : undefined;
    return undefined;
  }

  /**
   * Another program changed an open cell's files and nothing here is unsaved: it is read again (Qixi Q0102), once they have
   * stopped changing and are whole, and no `git` is busy. A change made here meanwhile keeps the two apart instead.
   */
  private readAgainSoon(od: OpenDesign, seen?: string, n = 0): void {
    if (od.reread) return;
    od.reread = setTimeout(() => {
      od.reread = undefined;
      const ws = this.workspace;
      if (!ws || !od.cellDir || this.opened.get(od.design.id) !== od) return;
      if (unsavedOf(od.engine)) return this.keepIds();
      const cell = join(ws, od.cellDir), now = drawingOnDisk(cell);
      if (now === od.onDisk || !existsSync(cell)) return; // as it was again, or gone, which is another matter
      const again = () => this.readAgainSoon(od, now, n + 1);
      if (this.expanding.has(od.design.id) || (gitAtWork(cell) && n < GIT_TRIES)) return again();
      if (now !== seen) return this.readAgainSoon(od, now, 0);
      try {
        const files = readProjectDir(cellViewDir(cell), { remember: false });
        if (!files || !drawingWhole(files)) throw new Error("not whole");
        loadProject(files); // looked at first: what the session remembers as read must be what it shows
        this.readAgain(od);
      } catch {
        if (n < REREAD_TRIES) return again();
        od.unreadable = now;
        od.apart = "edited";
        this.toDesign(od.design.id, "saveProblem", { designId: od.design.id, text: this.saveNote(od)! });
      }
    }, REREAD_MS);
  }

  /** Read an open cell's files again, in place: everyone who has it open sees what is there now. Its undo starts again. */
  private readAgain(od: OpenDesign): void {
    const dir = cellViewDir(join(this.workspace!, od.cellDir!)), { files, onDisk } = this.readCell(dir, join(this.workspace!, od.cellDir!));
    const { engine, savedHistory } = this.engineOf(files!, dir); // throws before anything here is changed
    clearTimeout(od.saveTimer);
    this.leftBehind.set(od.engine, od.savedHistory);
    // What this server saved last isn't in what is there now (an older version was put back): it was only here (Qixi Q0102).
    // Put back and forth (`git stash`, then `pop`), one copy is enough: it is known by its last change.
    const has = (at: string | undefined) => savedHistory.some((b) => b.to === at), copies = this.keptCopies(od);
    let lost: string | undefined;
    if (od.savedHere !== undefined && !has(od.savedHere)) {
      lost = copies.find((c) => c.last === od.savedHere)?.dir;
      if (!lost) this.keepApart(od, (lost = this.unsavedPlace(od)), od.engine, od.savedHistory);
      od.savedHere = undefined;
    }
    const back = copies.find((c) => c.last !== undefined && has(c.last));
    if (!lost) od.savedHere ??= back?.last;
    const problem = !!lost || !!back || !!od.unreadable || !!od.apart;
    Object.assign(od, { engine, savedHistory, onDisk, selections: new Selections(), moves: { schematic: new LastMoves(), layout: new LastMoves() } });
    od.saveTimer = od.apart = od.unreadable = od.failed = od.netCache = od.netPages = od.boardCache = od.boardLoading = od.fillsLoading = undefined;
    this.follow(od);
    designLoads.count++;
    const id = od.design.id;
    if (problem) this.sayNote(od);
    this.toDesign(id, "opened", { designId: id, note: `${od.design.label} was changed outside Qixi (a git pull, a sync or another program) and is shown as it is there now. ${lost ? `What was saved here last isn't in it: it is kept in ${relKey(this.workspace!, lost)}. ` : ""}Undo starts again from here` });
    this.toDesign(id, "files", { designId: id });
    if (problem) this.keepIds(); // it may have its id back
  }
  /** What was saved of a copy that was read again, for a change that comes to it late. */
  private leftBehind = new WeakMap<Engine, HistoryBatch[]>();

  /** A cell's saved files, and what they said: the same before and after reading, so a change in between isn't missed. */
  private readCell(dir: string | undefined, cell: string | undefined): { files: FileMap | undefined; onDisk: string | undefined } {
    for (let n = 0; ; n++) {
      const onDisk = cell ? drawingOnDisk(cell) : undefined, files = tracked(() => readProjectDir(dir));
      // Reading may take a line out itself (a whiteboard in the trash): then once more. Still changing: the first look counts, and it is seen as changed.
      if (!cell || n === 2 || drawingOnDisk(cell) === onDisk) return { files, onDisk };
    }
  }

  private engineOf(files: FileMap, dir: string | undefined): { engine: Engine; savedHistory: HistoryBatch[] } {
    const loaded = loadProject(files);
    // Runs saved inside older designs become run folders next to it, and the newest runs are read back (D0124).
    if (dir) loaded.project.simulation = prepareRuns(dir, loaded.runFiles, loaded.project);
    return { engine: new Engine(loaded.project, host), savedHistory: loaded.history };
  }

  /** Send an open cell's changes to its windows, and save them. */
  private follow(od: OpenDesign): void {
    const { engine } = od;
    let late: string | undefined;
    engine.subscribe((txn, state) => {
      if (od.engine !== engine) {
        // A call that began before the cell was read again ends on the copy from before: kept, not lost (Qixi Q0102).
        late ??= this.unsavedPlace(od);
        this.keepApart(od, late, engine, this.leftBehind.get(engine) ?? []);
        this.toDesign(od.design.id, "saveProblem", { designId: od.design.id, text: this.saveNote(od)! });
        return;
      }
      const base = { seq: txn.seq, actor: txn.actor, kind: txn.kind, summary: describe(txn, state, engine.log) };
      // Lean connections (zhinu/v3, D0204) get the patches without the sheets' KiCad text; both are made once.
      let full: string | undefined, lean: string | undefined;
      for (const c of this.on(od.design.id)) {
        if (!this.hears(c, "txn")) continue;
        if (c.lean) lean ??= JSON.stringify({ event: "txn", data: { ...base, patches: leanPatches(txn.patches) } });
        else full ??= JSON.stringify({ event: "txn", data: { ...base, patches: txn.patches } });
        this.sendRaw(c, c.lean ? lean! : full!);
      }
      this.taskChange(od, txn);
      this.settleMarks(od);
      if (txn.kind === "do") this.partsMoved(od, "schematic", txn.actor, movedSymbols(txn.patches, state).map((m) => ({ key: m.uuid, ref: m.ref })));
      this.scheduleSave(od);
    });
    this.settleMarks(od);
  }

  /** A check's marks go once their problem is gone, whoever fixed it: looked at when the changes pause, and only while there are marks. */
  private settleMarks(od: OpenDesign): void {
    clearTimeout(od.marksTimer);
    if (!looksAtMarks(od.engine.state)) return;
    od.marksTimer = setTimeout(() => {
      if (this.opened.get(od.design.id) !== od) return;
      const t = performance.now();
      try {
        const resolved = resolvedMarks(od.engine.state);
        if (resolved.length) od.engine.dispatch(CHECKS, [{ type: "overlay.clear", args: { resolved } }], { why: "the problem is gone" });
      } catch (e) { console.warn(`Marks of a check not looked at: ${(e as Error).message}`); }
      // A big cell's check takes long: it then waits for a longer pause.
      od.marksPause = Math.min(60_000, Math.max(MARKS_PAUSE_MS, (performance.now() - t) * 50));
    }, od.marksPause ?? MARKS_PAUSE_MS);
    od.marksTimer.unref?.();
  }

  /** A folder of its own for changes that can't be saved in the cell's; an earlier one stays. */
  private unsavedPlace(od: OpenDesign): string {
    const base = join(this.workspace!, KB_LOCAL_DIR, "unsaved", `${bareCellPath(od.cellDir ?? od.design.id.replace(/[^\w.-]+/g, "_"))}-${host.now().replace(/\W/g, "-")}`);
    let dir = base;
    for (let n = 2; existsSync(dir); n++) dir = `${base}-${n}`;
    return dir;
  }
  private keepApart(od: OpenDesign, dir: string, e: Engine, saved: HistoryBatch[]): void {
    const history = [...saved, ...batchTransactions(e.unsaved, e.state, saved.length + 1)], last = history.at(-1)?.to;
    writeProjectDir(join(dir, "views/schematic"), saveProject(e.state, history));
    writeFileSync(join(dir, UNSAVED_JSON), `${JSON.stringify({ schemaVersion: 1, cell: od.cellDir, ...(od.writtenId ? { id: od.writtenId } : {}), ...(last ? { last } : {}) }, null, 2)}\n`);
  }

  /** A KiCad file open with nothing changed, and a cell made from it came with a pull: its windows go on in that cell (Qixi Q0102). */
  private nowACell(od: OpenDesign, index: CellEntry[]): void {
    const from = od.design.id;
    if (od.cellDir || od.design.own || od.design.copyOnly || unsavedOf(od.engine) || this.expanding.has(from)) return;
    const to = this.idNow(from, index);
    if (to === from) return;
    this.opened.delete(from);
    if (this.recent === from) this.recent = undefined;
    for (const c of this.clients.values()) if (c.designId === from && c.actor) {
      // The cell they have open goes on, so what a page holds for it stays (its Chat window, half a message's place); then it is read anew.
      this.send(c, { event: "cellId", data: { from, to } });
      void Promise.resolve(this.handlers["cell.open"]({ id: to }, c as Client & { actor: Actor })).catch(() => undefined);
    }
  }

  private place(od: OpenDesign, to: string): void {
    const from = od.cellDir!;
    od.cellDir = to;
    if (od.design.own || od.design.copyOnly) od.design.dir = join(this.workspace!, to, relative(join(this.workspace!, from), od.design.dir)); // the same object: a call under way holds it
  }

  /** Qixi moved a cell (`cell.move`): its open copy goes on in the new place (Qixi Q0084). */
  private cellMoved(from: string, to: string): void {
    for (const od of this.opened.values()) {
      if (od.cellDir !== from || od.apart) continue;
      this.place(od, to);
      od.onDisk = drawingOnDisk(join(this.workspace!, to));
    }
    this.keepIds();
  }

  /** What a person should know about saving this cell: why it isn't saved into its folder, or changes from when it was are still kept apart. */
  private saveNote(od: OpenDesign | undefined): string | undefined {
    const ws = this.workspace;
    if (ws && od?.failed) return `${od.design.label} couldn't be saved (${od.failed}). ${od.unsavedIn ? `Your changes are kept in ${relKey(ws, od.unsavedIn)}` : "Your changes are only in this window"}, and the next change tries again`;
    if (!ws || !od?.cellDir) return undefined;
    if (od.apart && od.unsavedIn) return `${whyApart(od)}. Your changes are kept in ${relKey(ws, od.unsavedIn)}${od.apart === "gone" || od.apart === "waiting" ? ". Put the folder back as it was while this cell is open and they are saved in it" : " and aren't in that folder. Open the cell again to see what is there"}`;
    if (od.apart === "edited") return `${whyApart(od)} and can't be read now. What is changed here is kept apart, not saved over them`;
    if (od.apart) return `${whyApart(od)}. Changes to the schematic are kept apart, not saved in it; the rest can't be saved`;
    const kept = this.keptFor(od);
    return kept.length ? `Changes to ${od.design.label} that couldn't be saved in its folder, or were replaced there, aren't in this cell. They are in ${kept.join(" and ")}; delete that folder once you don't need them` : undefined;
  }

  private sayNote(od: OpenDesign): void {
    const text = this.saveNote(od);
    this.toDesign(od.design.id, "saveProblem", { designId: od.design.id, ...(text ? { text } : {}) });
  }

  /** Where changes to this cell are kept that aren't in it: a copy whose last change is in the cell's history again isn't named. */
  private keptFor(od: OpenDesign): string[] {
    return this.keptCopies(od).filter((c) => c.last === undefined || !od.savedHistory.some((b) => b.to === c.last)).map((c) => relKey(this.workspace!, c.dir));
  }
  private keptCopies(od: OpenDesign): { dir: string; last?: string }[] {
    const top = join(this.workspace!, KB_LOCAL_DIR, "unsaved");
    if (!existsSync(top)) return [];
    return readdirSync(top, { recursive: true, encoding: "utf8" }).filter((f) => basename(f) === UNSAVED_JSON).flatMap((f) => {
      try {
        const of = JSON.parse(readFileSync(join(top, f), "utf8")) as { cell?: string; id?: string; last?: string };
        // A copy kept before the folders ended in `.cell` (Qixi Q0577) names the folder without it.
        return (of.cell !== undefined && od.cellDir !== undefined && bareCellPath(of.cell) === bareCellPath(od.cellDir)) || (of.id !== undefined && of.id === od.writtenId) ? [{ dir: dirname(join(top, f)), ...(of.last ? { last: of.last } : {}) }] : [];
      } catch {
        return []; // not one of ours
      }
    }).sort((a, b) => (a.dir < b.dir ? -1 : 1));
  }

  private renameOpen(od: OpenDesign, to: string): void {
    const from = od.design.id;
    if (!od.design.own && !od.design.source) od.design.source = from;
    od.design.id = to;
    this.opened.delete(from);
    this.opened.set(to, od);
    const board = od.boardCache;
    // The id is inside the text sent to windows too: with the old one there, no window takes the board for this cell's.
    if (board?.designId === from) od.boardCache = { ...(board.from ? { from: board.from } : {}), ...(board.fills !== undefined ? { fills: board.fills } : {}), designId: to, text: board.text && withDesignId(board.text, from, to) };
    this.layoutEd.rename(from, to);
    renameDrc(from, to);
    renameFabFiles(from, to);
    renamePours(from, to);
    this.faultsKept.rename(from, to);
    for (const c of [...this.clients.values(), ...[...this.away.values()].map((a) => a.client)]) {
      if (c.designId === from) c.designId = to;
      if (c.here === from) c.here = to;
    }
    if (this.recent === from) this.recent = to;
    for (const [who, id] of this.lastOf) if (id === from) this.lastOf.set(who, to);
    const busy = this.expanding.get(from);
    if (busy !== undefined) {
      this.expanding.delete(from);
      this.expanding.set(to, busy);
    }
    this.shared.delete(from) && this.shared.add(to);
    this.broadcast("cellId", { from, to, ...(od.besides ? { note: od.besides } : {}) });
    delete od.besides;
    this.code.runs.rename(from, to);
  }

  /** Call a method as a connection, from inside the session (a host add-on's tool, D0225): the same checks as a message. */
  private invoke(client: Client & { actor: Actor }, method: string, params: unknown): Promise<unknown> {
    const h = this.handlerFor(client, method, params);
    // The tool that asks is open to viewers; what it writes counts as the person's all the same (Q0059).
    const person = this.limited(client);
    if (person !== undefined && this.accessFor(method, params) !== "viewer") this.limits!.wrote(person, Buffer.byteLength(JSON.stringify(params ?? {})));
    return this.as(client, async () => {
      try {
        const out = await h(params as never, client);
        this.tasksSaw(client, method, params);
        return this.sayWhose(client, out);
      } catch (e) {
        if (e instanceof CellTaken) e.message = takenWords(this.withWhose(client, e.there));
        throw e;
      }
    });
  }

  /** The cell that was there already, with whose it is where people sign in (Qixi Q0101). The same object. */
  private withWhose(client: Client & { actor: Actor }, there: CellThere): CellThere {
    const asker = this.asker(client), by = asker && this.workspace ? cellBy(this.workspace, there.dir, asker) : undefined;
    if (by) Object.assign(there, isMine(by, asker!) ? { mine: true } : { by });
    return there;
  }
  /** An import's answer, when it opened the cell that is there. */
  private sayWhose<T>(client: Client & { actor: Actor }, result: T): T {
    if (!result || typeof result !== "object" || result instanceof RawJson) return result;
    const { there, also } = result as { there?: Partial<CellThere>; also?: Partial<CellThere> };
    if (there?.why === "file" && there.dir) this.withWhose(client, there as CellThere);
    if (also?.why === "name" && also.dir) this.withWhose(client, also as CellThere);
    return result;
  }

  /**
   * Something new may have this name where it goes, or `CellTaken` says which cell has it there (Qixi Q0101). Nothing may
   * wait between this and making it. `also`: one elsewhere has the name, which is said and nothing more.
   */
  private nameFree(name: string, to: NewHome = {}): { also?: CellThere } {
    const { there, also } = this.cellNamed(name, to);
    if (there) throw new CellTaken(there);
    return also ? { also } : {};
  }
  private cellNamed(name: string, to: NewHome = {}): { there?: CellThere; also?: CellThere } {
    const ws = this.workspace, clean = typeof name === "string" ? name.trim() : "";
    if (!ws || !clean) return {};
    if (isKb(ws)) return cellsOfName(ws, clean, to);
    // A plain folder: its cells are its folders.
    const key = cellNameKey(clean), d = scanWorkspace(ws).find((x) => cellNameKey(x.name) === key || x.folder.toLowerCase() === clean.toLowerCase());
    return d ? { there: { cell: d.id, title: d.name, dir: d.folder, why: "name", schematic: true } } : {};
  }

  /** A name Qixi gives, which nobody chose: with a number when it is taken. */
  private ownName(name: string, to: NewHome = {}): string {
    return this.workspace && isKb(this.workspace) ? freeCellName(this.workspace, name, to) : name;
  }

  /**
   * A cell from another tool's files. The very files that somebody imported already open the cell that is there; one that
   * only has the name is refused, for it may be something else or an older state. `another`: one of their own was asked for. `named`: a
   * person typed the name, so the one that is there is said and not opened. No name: Qixi's own (`unnamed`).
   */
  private async importedCell(typed: string | undefined, unnamed: string, client: Client & { actor: Actor }, o: { hash?: string | undefined; another?: boolean | undefined; named?: boolean | undefined; build?: ((e: Engine) => void) | undefined; from?: { project: Project; ref: string } }): Promise<{ designId: string; there?: CellThere; also?: CellThere; shown?: ShownTo }> {
    const kb = this.workspace && isKb(this.workspace) ? this.workspace : undefined, hash = typeof o.hash === "string" && o.hash.length < 20_000 ? o.hash : undefined;
    let name = typed?.trim() || unnamed;
    const there = kb && hash && !o.another ? cellOfFiles(kb, hash, name) : undefined;
    if (there && o.named) throw new CellTaken(there);
    const made = ({ designId, shown }: { designId: string; shown?: ShownTo }) => ({ designId, ...(shown ? { shown } : {}) });
    if (there) return { ...made(await this.handlers["cell.open"]({ id: there.cell }, client)), there };
    if (!typed?.trim()) name = this.ownName(name);
    const also = this.nameFree(name);
    return { ...made(await this.createDesign(name, client, o.build, o.from, undefined, true, undefined, hash)), ...also };
  }

  /** The host add-ons that are on, with their tools that may run now. */
  private hostOn() {
    const on = this.features.on();
    // A tool of an add-on inside the host's (D0297) goes with that add-on.
    return this.hostAddons.filter((a) => on.has(a.manifest.id)).map((a) => ({ ...a, tools: a.tools.filter((t) => (!t.module || on.has(t.module)) && (t.needs ?? []).every((n) => on.has(n))) }));
  }

  /**
   * Build the handlers of the add-ons that are on, and stop those turned off
   * (D0127). An add-on that is off has no handlers at all, so its methods are
   * absent; its files stay on disk.
   */
  private loadAddons(turnedOff: string[]) {
    if (turnedOff.includes("lab")) {
      this.labHost?.close();
      this.labHost = undefined;
      this.sharedLab?.close();
      this.sharedLab = undefined;
    }
    if (turnedOff.includes("rooms")) {
      this.rooms?.close();
      this.tasks?.close();
      this.rooms = this.tasks = undefined;
    }
    const next: Record<string, unknown> = {};
    for (const id of this.features.on()) Object.assign(next, this.addonFactories[id]?.());
    this.addon = next as typeof this.addon;
  }

  /** Which listed files the Plot window can plot (D0497): judged in the background; windows list again once some are. */
  private plotSources = new PlotSources(() => {
    for (const id of new Set(this.opened.keys())) this.toDesign(id, "files", { designId: id });
  });

  /** Mark files that are an add-on's data (D0127), so the explorer can show them as belonging to one that is off. */
  private tagAddons(dir: string, files: { path: string; size: number; mtime?: number }[]): ListedFile[] {
    if (!this.workspace) return files;
    const base = relKey(this.workspace, dir);
    if (base.startsWith("..")) return files;
    return files.map((f) => {
      const rel = base ? `${base}/${f.path}` : f.path;
      const a = this.features.addonOf(rel);
      // A cell's board (Qixi Q0031: `<cell>/views/whiteboard/<name>.json`), or one the v17 migration left in chat/whiteboards/.
      const inView = /^(projects\/.+)\/views\/whiteboard\/[^/]+\.json$/.exec(rel)?.[1];
      const wb = inView ? cellViewBoardOf(join(this.workspace!, rel), cellKeyOf(inView)) : /^chat\/whiteboards\/[^/]+\.json$/.test(rel) ? cellBoardOf(join(this.workspace!, rel)) : undefined;
      return a || wb ? { ...f, ...(a ? { addon: a } : {}), ...(wb ? { whiteboard: wb } : {}) } : f;
    });
  }

  /** Whose connection this is and the cell it is on, for the server's log. */
  whoIsOn(ws: unknown): string {
    const c = [...this.clients.values()].find((x) => x.ws === ws);
    if (!c) return "not known";
    return `${this.standing(c)?.person ?? c.actor?.id ?? "no name yet"}, ${this.designIdOf(c) ?? "no cell open"}`;
  }

  /** Attach a new connection (a WebSocket, or an in-process one). `info`: how it connected, for the session map (D0078). */
  connect(ws: ServerSocket, how: { userAgent?: string; inProcess?: boolean; access?: Access; room?: Client["room"] } = {}): void {
    const { access, room, ...info } = how;
    const client: Client = { id: randomUUID(), since: Date.now(), ws, info, active: 0, ...(access ? { access } : {}), ...(room ? { room } : {}) };
    this.clients.set(client.id, client);
    // The chat's own agent isn't a window: it doesn't count as one, and is never one too many.
    const who = info.inProcess ? undefined : this.limited(client);
    if (who !== undefined) {
      const theirs = [...this.clients.values()].filter((c) => !c.info.inProcess && c.access?.device && this.standing(c)?.person === who);
      const max = this.limits!.settings.connections;
      if (theirs.length > max) {
        // Told why on their first call, then closed; more of them than are allowed at all are closed at once.
        client.over = `You have ${max} windows connected already, as many as this server's owner allows: close some, then reload this one`;
        if (theirs.filter((c) => c.over).length > max) return void (this.clients.delete(client.id), ws.close?.());
        setTimeout(() => ws.close?.(), OVER_CLOSE_MS).unref();
      }
    }
    // A promise nobody waits for ends Node when it fails: whatever a message is, it may not.
    ws.on("message", (raw) => void this.onMessage(client, String(raw)).catch((e: Error) => console.error(`Qixi: a message couldn't be answered: ${e.message}`)));
    ws.on("close", () => {
      // Followers of this window may now be on another design (an agent: its person's other window).
      const before = new Map([...this.clients.values()].map((c) => [c.id, this.designIdOf(c)]));
      this.clients.delete(client.id);
      if (client.room) {
        for (const [at, c] of this.roomCells) if (c === client) this.roomCells.delete(at);
        if (client.work) this.jobs.endWork(client.work, "the end of the answer that began it");
      }
      this.sharedLab?.gone(client.id);
      this.rooms?.gone(client.id);
      this.tasks?.gone(client.id);
      this.seenNow(client);
      this.code.look();
      this.bigPlots.closeOwner(client.id);
      this.chat.takeBack({ asker: client.id });
      this.turns.left(client.id);
      // Its answer goes on without it for a while (Q0250); else the window is gone: a mode chosen in it can never be used again (batch 41 s3).
      if (!this.goesOnWithout(client)) {
        this.endAnswer(client.id, this.standing(client) ? ENDED.page : ENDED.signedOut);
        this.forgetWindow(client.id);
      }
      this.map.drop(client.id);
      this.map.changed();
      const had = this.presence.delete(client.id);
      this.announce(before);
      if (had) this.sendPresence(before.values());
      this.release();
      this.syncHere([client]);
    });
  }

  /** What the session map is built from (D0078). Never secrets: config without keys, URLs without user-info. */
  private probe?: { url: string; at: number; result: { ok: boolean; error?: string } };
  private async mapFacts() {
    const snap = this.chat.snapshot();
    const cfg = snap.config;
    let probe: { ok: boolean; error?: string } | undefined;
    if (cfg.provider === "openai-compatible" && cfg.model) {
      const url = cfg.baseUrl ?? DEFAULT_CONFIG.baseUrl!;
      if (!this.probe || this.probe.url !== url || Date.now() - this.probe.at > 15_000) {
        const r = await probeOpenAICompat(url, process.env.ZHINU_OPENAI_API_KEY);
        this.probe = { url, at: Date.now(), result: r.ok ? { ok: true } : { ok: false, error: `can't reach ${safeHost(url) ?? "the server"}` } };
      }
      probe = this.probe.result;
    }
    const u = this.unit.config();
    let board: { from: string } | null = null;
    try {
      if (this.boardWhere()) board = { from: this.boardCache?.designId === this.design?.id && this.boardCache?.from ? this.boardCache.from : "a board file" };
    } catch {
      board = null;
    }
    const facts: Omit<SessionFacts, "kicadCli" | "agentStats"> & { chat: Omit<SessionFacts["chat"], "stats" | "noVision"> } = {
      at: host.now(),
      server: { ...(this.rpcUrl() ? { url: this.rpcUrl()! } : {}), localOnly: !this.gate?.addresses().length },
      clients: [...this.clients.values()].flatMap((c) =>
        c.actor ? [{ connection: c.id, actor: c.actor, device: c.device ?? deviceOf(c.actor, c.info), ...(c.app ? { app: c.app } : {}), ...(this.presence.get(c.id)?.status ? { status: this.presence.get(c.id)!.status! } : {}), ...(isAgentBrowser(c.info) ? { agentBrowser: true } : {}) }] : [],
      ),
      // Heavy jobs and workers (D0251), add-ons that are on (D0254: boxes of the others are left out).
      jobs: this.jobs.running(), workers: this.jobs.workerInfo(), addons: [...this.features.on()],
      chat: {
        provider: cfg.provider, model: cfg.model, ...(cfg.baseUrl ? { baseUrl: cfg.baseUrl } : {}), ...(cfg.effort ? { effort: cfg.effort } : {}),
        anthropicHost: safeHost(process.env.ANTHROPIC_BASE_URL) ?? "api.anthropic.com",
        ...(probe ? { probe } : {}), conversations: snap.conversations, images: snap.images, agents: this.chat.agentStates(),
      },
      voice: this.voice.info(),
      unit: { ...(u.localFile ? { localFile: u.localFile.path } : {}), ...(u.testLogs ? { testLogs: u.testLogs.dir } : {}), ...(u.mes ? { mes: { enabled: u.mes.enabled, url: u.mes.url } } : {}) },
      ...(this.engine && this.design ? { design: { id: this.design.id, name: this.engine.state.name || this.design.label } } : {}),
      board,
    };
    return facts;
  }

  /**
   * Folders on this computer outside the knowledge base are the person's (batch 31 review of Q0017): an agent reaches
   * a folder only inside the knowledge base or one the person opened in Files (an explorer root of theirs or the
   * shared list). The actor kind is what the connection said in `hello` (the local-connection trust model).
   */
  private folderAllowed(actor: Actor, dir: string): void {
    if (actor.kind === "human") return;
    let real: string;
    try {
      real = realpathSync(dir);
    } catch {
      real = normalize(dir);
    }
    const within = (base: string) => {
      let b: string;
      try {
        b = realpathSync(base);
      } catch {
        b = normalize(base);
      }
      return isInside(real, b, { orSame: true });
    };
    if (this.workspace && within(this.workspace)) return;
    const st = this.explorerRoots.get(this.workspace, !!this.workspace && isKb(this.workspace), personOf(actor));
    const opened = [...(st.person?.roots ?? []), ...(st.shared?.roots ?? [])].flatMap((r) => (r.kind === "folder" ? [r.dir.startsWith("~") ? join(homedir(), r.dir.slice(1)) : r.dir] : []));
    if (opened.some(within)) return;
    throw new Error("Folders outside the knowledge base are for the person only: ask them to open it in Files (Add a folder…), or work in the knowledge base");
  }

  /**
   * A plot file of the knowledge base as plot data (D0505): an ngspice raw file named by its run folder, else a CSV / JSON.
   * Of a run only the signals `pick` names are read (D0587); without it, and for the others, there are names and units.
   */
  private async plotOfKbFile(file: string, plot: number, pick?: (p: PlotData) => string[]): Promise<PlotData> {
    if (!this.workspace) throw new Error("No knowledge base folder");
    const rel = (kbPathOf(file) ?? file).replace(/^\/+/, "");
    const full = this.folderPath("kb", rel);
    if (/\.raw$/i.test(rel)) {
      const run = await runColumns(full, {
        id: "record",
        nodes: () => {
          // run.json is in the run folder (Q0016: above points/<n>/<test>/), read through M's paths (plotFileWhat).
          const runDir = plotFileWhat(rel).runDir;
          try {
            return (JSON.parse(readFileSync(runDir ? this.folderPath("kb", `${runDir}/run.json`) : join(dirname(full), "run.json"), "utf8")) as { nodes?: Record<string, string> }).nodes;
          } catch {
            return undefined; // no run.json: the deck's own names
          }
        },
      });
      const { plot: pl } = run.run.head(plot), names = pick?.(pl) ?? [];
      if (!names.length) return pl;
      const read = new Map((await run.columns(names, plot)).map((t) => [t.name, t]));
      return { ...pl, traces: pl.traces.map((t) => read.get(t.name) ?? t) };
    }
    return parsePlot(readFileSync(full, "utf8"));
  }

  /** How a Plot window names a run's signals: by the run's own record, else its cell's nets (`plot.names`, D0505). */
  private runNaming(fileId: string, client: Client & { actor: Actor }): Naming {
    return {
      id: "window",
      nodes: async () => {
        const kb = kbPathOf(fileId);
        const n = kb ? await Promise.resolve(this.handlers["plot.names"]({ file: kb }, client)).catch(() => undefined) : undefined;
        return n && (n.run?.nodes ?? Object.fromEntries(n.nets.map((net) => [net, spiceNodeName(net)])));
      },
    };
  }

  /** A Plot window's file id (D0464: disk:<root>:<path> or folder:<dir>:<path>) as a path on this machine. */
  private plotFilePath(fileId: string, actor?: Actor): string {
    if (fileId.startsWith("folder:")) {
      const rest = fileId.slice("folder:".length);
      const i = rest.indexOf(":");
      const dir = openableDir(decodeURIComponent(rest.slice(0, i)));
      if (actor) this.folderAllowed(actor, dir);
      return insideDir(dir, rest.slice(i + 1));
    }
    const m = fileId.match(/^disk:(design|source|workspace):(.+)$/);
    if (!m) throw new Error(`Can't open ${fileId} as a big plot`);
    return this.folderPath(m[1] as "design" | "source" | "workspace", m[2]!);
  }

  private send(client: Client, msg: unknown) {
    if (msg && typeof msg === "object" && "event" in msg && !this.hears(client, String((msg as { event: unknown }).event))) return;
    // A zhinu/v3 or older client still sees "workspace" where v4 says "kb" (D0472, D0467).
    if (client.oldKbWords && msg && typeof msg === "object" && "event" in msg) {
      const e = msg as { event: string; data: unknown };
      msg = { ...e, data: oldKbWords(`event:${e.event}`, e.data) };
    }
    // A zhinu/v4 or older window has no Knowledge wiki link on its card: the wiki asked for opens its old section (Qixi Q0047).
    if (client.oldInfoSections && msg && typeof msg === "object" && (msg as { event?: string }).event === "view") {
      const e = msg as { event: string; data: Events["view"] };
      msg = { ...e, data: oldViewEvent(e.data) };
    }
    if (client.ws.readyState === client.ws.OPEN) client.ws.send(JSON.stringify(msg));
  }

  private sendRaw(client: Client, text: string) {
    if (client.ws.readyState === client.ws.OPEN) client.ws.send(text);
  }

  /** An event for every connection (workspace-wide: features, models, units, …). Events about one design go through toDesign. */
  /** After a kept ink or whiteboard change: every window hears it (kbInk, D0349). */
  private async kbInkChanged<T>(r: T | Promise<T>, c: Client & { actor: Actor }, what: Omit<Events["kbInk"], "by">): Promise<T> {
    const out = await r;
    this.broadcast("kbInk", { ...what, by: c.actor.kind === "human" ? c.actor.id : c.actor.model });
    return out;
  }

  /**
   * Where a caller's show / draw tools go (D0349, batch 15 item 6): the window it chats in (a chat's agent follows
   * it; a person's connection is its own), or the person's window named by its handle. A host add-on's window
   * (Niulang) gets that app and its open item; a Zhinü window its design. An agent with no window of its own (the
   * MCP bridge on its own) gets the design as before, unless the person has windows of more than one app open:
   * then it is ambiguous and the tool says so (and names the windows) instead of guessing.
   */
  private windowTarget(c: Client & { actor: Actor }, handle?: string): Methods["window.target"]["result"] {
    const person = personOf(c.actor);
    const mine = [...this.clients.values()].filter((x) => this.windowOf(x, person));
    let w: Client | undefined;
    if (handle) {
      w = mine.find((x) => windowHandle(x.id) === handle || x.id === handle);
      if (!w) throw new Error(`No window \`${handle}\` of yours is open (chat.windows lists them)`);
    } else {
      const own = this.ownWindow(c);
      w = own ? this.at(own) : undefined;
    }
    const of = (x: Client): Methods["window.target"]["result"] => {
      const a = this.appAddon(x);
      if (a) {
        const it = x.shows ?? a.chatHome?.(x.id);
        return { app: a.manifest.app ?? x.app!, window: windowHandle(x.id), ...(it ? { item: { id: it.id, title: it.label } } : {}) };
      }
      const d = this.designIdOf(x);
      return { app: "zhinu", window: windowHandle(x.id), ...(d ? { designId: d } : {}) };
    };
    if (w) return of(w);
    // No window of its own: the design as before (D0189), unless windows of another app are open too.
    const apps = new Set(mine.map((x) => (this.appAddon(x) ? x.app : "zhinu")));
    if (apps.size > 1) {
      const list = mine.map((x) => `\`${windowHandle(x.id)}\` (${this.appAddon(x) ? x.app : "Zhinü"}${this.windowOpen(x).open ? `: ${this.windowOpen(x).open}` : ""})`);
      return { app: "zhinu", ambiguous: `You aren't in one window's chat and ${person} has windows of more than one app open: ${list.join(", ")}. Say which with window (its handle), or ask them.` };
    }
    const d = this.designIdOf(c);
    return { app: "zhinu", ...(d ? { designId: d } : {}) };
  }

  private broadcast<E extends keyof Events>(event: E, data: Events[E]) {
    for (const c of this.clients.values()) if (c.actor) this.send(c, { event, data });
  }

  /** Tell each connection whose design changed (since `before`) which one it is on now ("opened"). */
  private announce(before: Map<string, string | undefined>) {
    for (const c of this.clients.values()) {
      const now = this.designIdOf(c);
      // A person's connection that only reads another window's design (a page still starting) isn't switched by it.
      const follows = c.designId === undefined && !c.follow && c.actor?.kind !== "agent";
      if (c.actor && now && !follows && before.get(c.id) !== now) this.send(c, { event: "opened", data: { designId: now } });
    }
  }

  private async onMessage(client: Client, raw: string) {
    let msg: { id: number; method: string; params: unknown };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof msg !== "object" || msg === null) return;
    // The id goes back with the answer: a deeply nested one could be read and not written.
    if (typeof msg.id !== "number" && !(typeof msg.id === "string" && (msg.id as string).length <= 100)) return;
    try {
      // Old method names (design.*, board.*) are deprecated aliases of the new ones (D0472), from any client.
      if (typeof msg.method === "string") msg.method = canonicalMethod(msg.method);
      if (client.over) {
        setImmediate(() => client.ws.close?.());
        throw new Error(client.over);
      }
      const person = this.limited(client);
      const bytes = person === undefined ? 0 : Buffer.byteLength(raw), most = this.limits?.settings.uploadBytes ?? 0;
      if (bytes > most) throw new Error(`That is ${(bytes / 1024 / 1024).toFixed(1)} MB: this server's owner allows ${(most / 1024 / 1024).toFixed(1)} MB at a time`);
      if (msg.method !== "hello" && !client.actor) throw new Error('Say "hello" with your actor first');
      this.placeKnown(client);
      const h = this.handlerFor(client, msg.method, msg.params);
      if (ACTIVE.has(msg.method) && !client.scoped) client.active = Date.now();
      let result: unknown;
      // The main thread's budget (Q0054): the handler's own first stretch is timed, and stretches while it runs logged.
      const token = this.stalls.begin(msg.method), going = { at: (client.called = Date.now()), by: personBehind(client.actor) };
      this.calls.add(going);
      try {
        const call = () => this.as(client, () => this.stalls.slice(msg.method, () => h(msg.params as never, client as Client & { actor: Actor })));
        if (person !== undefined && (this.accessFor(msg.method, msg.params) !== "viewer" || CHAT_WRITES.has(msg.method))) this.limits!.wrote(person, bytes);
        // Niulang's commands that write rebuild in its engine; the ones here are long by their nature.
        const long = person !== undefined && (LONG_WORK.has(msg.method) || (msg.method.startsWith("niulang.") && this.accessFor(msg.method, msg.params) !== "viewer"));
        const theirs = () => (person === undefined ? call() : this.limits!.during(person, call));
        result = await (!long ? theirs() : this.limits!.longWork(person, () => {
          // It may have waited: whoever left or was removed meanwhile starts nothing any more.
          if (!this.clients.has(client.id)) throw new Error("The window that asked is closed");
          this.checkAccess(client, msg.method, msg.params);
          return theirs();
        }));
      } catch (e) {
        if (client.actor) this.map.observe(client.id, client.actor, client.device ?? deviceOf(client.actor, client.info), msg.method, msg.params, false);
        throw e;
      } finally {
        this.stalls.end(token);
        this.calls.delete(going);
      }
      this.map.observe(client.id, client.actor!, client.device ?? deviceOf(client.actor!, client.info), msg.method, msg.params, true);
      this.tasksSaw(client as Client & { actor: Actor }, msg.method, msg.params);
      if (MAP_CHANGES.has(msg.method)) this.map.changed();
      // An app's window says which item it shows in its own way (Niulang's view); Zhinü's cells are followed in cell.open.
      if (client.app && client.app !== "zhinu") this.syncHere([client]);
      if (client.actor) this.sayWhose(client as Client & { actor: Actor }, result);
      if (result instanceof RawJson) this.sendRaw(client, `{"id":${JSON.stringify(msg.id)},"result":${result.text}}`);
      else this.send(client, { id: msg.id, result: client.oldKbWords ? oldKbWords(msg.method, result) : result });
      // Newcomers learn who is already here.
      if (msg.method === "hello") this.send(client, { event: "presence", data: await this.as(client, () => this.handlers["presence.list"]({}, client as Client & { actor: Actor })) });
    } catch (e) {
      if (e instanceof CellTaken && client.actor) e.message = takenWords(this.withWhose(client as Client & { actor: Actor }, e.there));
      const words = (e as Error).message, asks = askedIn(words);
      this.send(client, { id: msg.id, error: { message: withoutAsk(words), ...(asks ? { asks } : {}), ...(e instanceof CellTaken ? { there: e.there } : {}), ...(e instanceof AccessRefusal ? { refused: true as const } : {}) } });
    }
  }

  private scheduleSave(od: OpenDesign) {
    if (!this.workspace) return;
    clearTimeout(od.saveTimer);
    od.saveTimer = setTimeout(() => this.flushOne(od), 800);
  }

  /** Stop helper processes (the voice worker). */
  close(): void {
    // What was being answered is saved as far as it came, and says so.
    for (const t of this.turns.running()) this.endAnswer(t.window, ENDED.restart);
    for (const a of this.away.values()) clearTimeout(a.timer);
    for (const od of this.opened.values()) clearTimeout(od.reread);
    this.forgetRemoved(); // removed in the terminal a moment ago: what is in the files now may be from this server's memory
    this.bigPlots.closeAll();
    this.python.stop();
    this.code.close();
    this.offJobs();
    this.map.close();
    this.voice.stop();
    this.unit.close();
    this.labHost?.close();
    this.sharedLab?.close();
    this.rooms?.close("away");
    this.connected.close();
    this.tasks?.close();
    this.features.close();
    this.sharedLibrary.close();
    this.offKbWatch?.();
    this.stalls.close();
    for (const a of this.hostAddons) void Promise.resolve(a.stop?.()).catch(() => undefined);
    void this.kbIndex.close();
  }

  /**
   * An add-on's commands on a Zhinü cell (AddonHost.editCell; Qixi Q0025, batch 33 n2): on the open copy when one is
   * open (its windows see the change, it's undoable and saved as usual), else on its files.
   */
  private async editCellFor(designDirRel: string, commands: CommandCall[], actor: Actor, why: string): Promise<{ open: boolean }> {
    if (!this.workspace) throw new Error("this server has no knowledge base");
    const want = resolve(join(this.workspace, designDirRel));
    for (const [id, od] of this.opened) {
      const dir = designDir(this.workspace, id);
      if (!dir || resolve(dir) !== want) continue;
      od.engine.dispatch(actor, commands, { why });
      if (!this.flushOne(od)) throw new Error(this.saveNote(od));
      return { open: true };
    }
    editCellHeadless(this.workspace, designDirRel, commands, actor, why);
    return { open: false };
  }

  /** Save every open design now if anything changed since its last save (D0029). */
  flush(): void {
    for (const od of this.opened.values()) this.flushOne(od);
  }

  /**
   * Save an open cell now if it has changes. It never throws: a timer, a closing connection and the server's stop call it,
   * and an error there would end the server with everybody's changes. False: neither saved nor kept, only in memory still.
   */
  private flushOne(od: OpenDesign): boolean {
    clearTimeout(od.saveTimer);
    od.saveTimer = undefined;
    // A copy put away (its cell deleted, or read again from disk) is never written: that would bring the old cell back.
    if (this.opened.get(od.design.id) !== od) return true;
    // Just opening a design (its import) isn't a reason to save a copy.
    if (!this.workspace || !unsavedOf(od.engine)) return true;
    let why: string;
    try {
      this.save(od);
      return true;
    } catch (e) {
      console.error(`Qixi: ${od.design.id} couldn't be saved:`, e);
      why = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
    }
    try {
      this.keepApart(od, (od.unsavedIn ??= this.unsavedPlace(od)), od.engine, od.savedHistory);
    } catch (e) {
      console.error(`Qixi: ${od.design.id} couldn't be kept apart either:`, e);
      od.unsavedIn = undefined;
    }
    od.failed = why;
    this.sayNote(od);
    return !!od.unsavedIn;
  }

  /** Its folder is gone, isn't surely its own or was changed outside Qixi: what was changed is kept, and said (Qixi Q0084, Q0102). */
  private saveApart(od: OpenDesign): void {
    this.keepApart(od, (od.unsavedIn ??= this.unsavedPlace(od)), od.engine, od.savedHistory);
    od.failed = undefined;
    this.sayNote(od);
  }

  private save(od: OpenDesign, again = false): void {
    const e = od.engine, d = od.design, ws = this.workspace!;
    refuseNewerKb(ws); // kept apart, not saved over a newer format
    const history = [...od.savedHistory, ...batchTransactions(e.unsaved, e.state, od.savedHistory.length + 1)];
    const files = saveProject(e.state, history); // made before the look, so little time is between that and writing
    if (this.look(od)) return this.saveApart(od);
    // An open cell's own folder, looked at just now; a KiCad file gets one here.
    const dir = od.cellDir ? cellViewDir(join(ws, od.cellDir)) : this.folderFor(d);
    // Who, for the knowledge history's deletes (Qixi Q0042): the last change's actor (a person's handle or a model id).
    const last = [...e.unsaved].reverse().find((t) => t.kind !== "import")?.actor as { kind?: string; id?: string; model?: string } | undefined;
    const by = last ? (last.kind === "agent" ? last.model ?? last.id : last.id) : undefined;
    // Once more right before the first file is written: reading what is there takes a while in a large cell (Qixi Q0102).
    // Its folder may have been renamed meanwhile, and the look followed it: then from the start, into the new one.
    const place = () => od.cellDir && cellViewDir(join(ws, od.cellDir)), was = place();
    let begun = false;
    try {
      if (!writeProjectDir(dir, files, { ...(by ? { by } : {}), still: () => (begun = !this.look(od) && place() === was) })) {
        if (!od.apart && !again) return this.save(od, true);
        od.apart ??= "edited";
        return this.saveApart(od);
      }
    } finally {
      // What the files say now, before anything else is done: a file that comes later is another program's.
      if (begun && od.cellDir) od.onDisk = drawingOnDisk(join(ws, od.cellDir));
    }
    // The plain netlist, derived like circuit.cir (D0506, superseding D0028's enriched-netlist.json): parts, pins, nets,
    // no knowledge in it (that is joined on demand); an old enriched-netlist.json goes to the backups (never deleted);
    // the bill of materials as KiCad would write it (D0047). Shared with editCellHeadless (batch 33 review fix 8).
    // The drawing is saved by now: without these two it still is, and the next save makes them again.
    try {
      writeDerivedFiles(ws, dir, e.state);
    } catch (err) {
      console.error(`Qixi: ${d.id} is saved, but its netlist or parts list couldn't be written:`, err);
    }
    // circuit.cir, generated (D0124): what the sim files include; best effort (a broken model mustn't stop saving).
    try {
      void this.as({ pinned: od }, () => this.handlers["sim.circuit"]({}, {} as never));
    } catch {
      /* written again on the next run */
    }
    // A cell from before Q0084 has no README: its id (its folder's name until now) is written down, so it stays when the folder is renamed.
    if (od.cellDir && isKb(ws) && !existsSync(join(ws, od.cellDir, "README.md"))) writeCellMeta(join(ws, od.cellDir), { id: cellIndex(ws).find((c) => c.dir === od.cellDir)?.id ?? cellNameOf(od.cellDir), ...(od.writtenId ? { id: od.writtenId } : {}), title: e.state.name || basename(od.cellDir) });
    const top = join(dir, "schematic.jsonl");
    if (od.cellDir && existsSync(top) && readFileSync(top, "utf8") !== files["schematic.jsonl"]) {
      // Another program wrote it right behind this save (Qixi Q0102): what was saved isn't there any more, so it is kept apart.
      const noted = od.onDisk;
      od.onDisk = "written over";
      if (this.look(od)) return this.saveApart(od);
      od.onDisk = noted;
    }
    od.savedHistory = history;
    od.savedHere = history.at(-1)?.to;
    e.markSaved();
    if (od.unsavedIn || od.failed || od.unreadable !== undefined) {
      if (od.unsavedIn) rmSync(od.unsavedIn, { recursive: true, force: true }); // only this copy of what is saved now
      od.unsavedIn = od.failed = od.unreadable = undefined;
      this.sayNote(od);
    }
    this.toDesign(d.id, "files", { designId: d.id });
  }

  // ---- Answers that go on without their page (Q0250) ----

  private readonly goesOnMs = goesOnMs();
  private readonly turns = new Turns(Math.max(this.goesOnMs, 60_000));
  /** What ends each answer that is being given: saves it as far as it came and tells its pages. */
  private readonly ending = new WeakMap<Turn, () => void>();
  /**
   * Where answers work whose page is gone, or gave them to another page: the connection as it was, so that who asks, where and with which rights
   * stay what they were until the answer is over. `to`: the window that shows it now. By the gone window's id, or, when that window is still there and may
   * ask something else, by a name of its own (`takeOver`): never by the id of a connection that is open, or two answers would share one entry.
   */
  private readonly away = new Map<string, { client: Client; level: AccessLevel | undefined; timer?: ReturnType<typeof setTimeout>; to?: string }>();

  /** A connection, or one whose answer still goes on. */
  private at(id: string): Client | undefined {
    return this.clients.get(id) ?? this.away.get(id)?.client;
  }
  /** The window that has a window's chat now. */
  private nowIn(id: string): string {
    for (let k = 0; k < 20; k++) {
      const to = this.away.get(id)?.to;
      if (to === undefined) return id;
      id = to;
    }
    return id;
  }

  /** The page is gone in the middle of an answer. True: it goes on, in another window of theirs that shows it, or waiting for one. */
  private goesOnWithout(c: Client): boolean {
    const t = this.turns.of(c.id), now = this.standing(c);
    if (!t || !this.goesOnMs || !now || c.over || c.info.inProcess) return false;
    this.away.set(c.id, { client: this.asItWas(c), level: now.level });
    const reader = [...t.readers].map((id) => this.clients.get(id)).find((r) => r && !this.turns.of(r.id));
    if (reader) this.takeOver(t, reader, false);
    else {
      const a = this.away.get(c.id)!;
      a.timer = setTimeout(() => this.endAnswer(c.id, ENDED.time(this.goesOnMs)), this.goesOnMs);
      a.timer.unref();
      // Windows opened and closed again don't add up.
      const theirs = this.turns.running().filter((x) => !this.clients.has(x.window) && samePerson(x.person, t.person));
      for (const x of theirs.slice(0, Math.max(0, theirs.length - MOST_AWAY))) this.endAnswer(x.window, ENDED.many);
    }
    return true;
  }

  /** A record of a window with the cell its agent worked in, also when that wasn't open in the window itself. */
  private asItWas(c: Client): Client {
    const on = this.designIdOf(c);
    return { ...c, ...(on !== undefined ? { designId: on } : {}) };
  }

  /** The person is back in window `c`: the chat, its agent's conversation and its cards are that window's. */
  private takeOver(t: Turn, c: Client, proved: boolean): void {
    const from = t.window, old = this.at(from);
    if (from === c.id || !old) return;
    if (this.chat.hasConversation(c.id)) this.chat.drop(c.id); // a finished one: it goes on from the saved chat when it is opened again
    const a = this.away.get(from);
    if (a) {
      clearTimeout(a.timer);
      delete a.timer;
      a.to = c.id;
    } else if (this.chat.placeIn(from) === from) {
      // It was asked there, and that page is still open: it may go to another cell or ask something else, this answer stays where it is.
      const place = `asked-${randomUUID()}`, shows = this.appAddon(old)?.chatHome?.(from);
      this.away.set(place, { client: { ...this.asItWas(old), ...(shows ? { shows: { id: shows.id, label: shows.label } } : {}) }, level: this.standing(old)?.level, to: c.id });
      // The chat's own agent; another one that follows this window goes on doing so.
      for (const x of this.clients.values()) if (x.follow === from && x.ofChat !== undefined && this.chat.placeOf(x.ofChat) === from) {
        x.follow = place;
        if (x.actor && this.agentWindows.get(x.actor.id) === from) this.agentWindows.set(x.actor.id, place);
      }
      this.chat.workIn(from, place);
    }
    // Straight to the window it is in now: the one between may ask something of its own, and go.
    for (const x of this.away.values()) if (x.to === from) x.to = c.id;
    this.chat.move(from, c.id, proved);
    t.window = c.id;
    t.readers.delete(c.id);
    if (this.clients.has(from)) t.readers.add(from); // the same tab twice: both show it
    const chat = this.chatCurrent.get(from), conv = this.chatConv.get(from);
    if (chat) this.chatCurrent.set(c.id, chat);
    if (conv) this.chatConv.set(c.id, conv);
    this.chatFocusSent.delete(c.id); // it may stand somewhere else: told with the next message
    this.chatLog.move(from, c.id);
    this.map.changed();
  }

  /** Ends a window's answer now, if one is being given, and its conversation. */
  private endAnswer(window: string, why: string): void {
    const t = this.turns.of(window);
    if (t) t.why ??= why;
    this.chat.drop(window, false);
    if (t) this.over(t, why);
    this.letGo(window);
  }
  private over(t: Turn, why: string): void {
    t.why ??= why;
    this.ending.get(t)?.();
  }

  /** Its answer is over: agents that worked in the old window's place are in the new one's, and nothing is kept of the old one. */
  private agentsMove(window: string): void {
    for (const id of this.away.keys()) {
      if (id === window || this.nowIn(id) !== window) continue;
      const before = new Map([...this.clients.values()].map((c) => [c.id, this.designIdOf(c)]));
      for (const c of this.clients.values()) if (c.follow === id) c.follow = window;
      for (const [agent, w] of this.agentWindows) if (w === id) this.agentWindows.set(agent, window);
      this.announce(before);
    }
    this.chat.workIn(window, window);
    this.letGo(window);
  }

  /** The conversation is over: nothing is kept of the windows it was in before. */
  private letGo(window: string): void {
    const gone = [...this.away.keys()].filter((id) => this.nowIn(id) === window);
    if (!gone.length) return;
    const were = new Set(gone.map((id) => this.away.get(id)!.client.id));
    for (const id of gone) clearTimeout(this.away.get(id)!.timer);
    for (const id of gone) this.away.delete(id);
    for (const id of were) this.forgetWindow(id);
    this.release();
    this.map.changed();
  }
  /** Unless it is open, or an answer still works in its place. */
  private forgetWindow(id: string): void {
    if (this.clients.has(id) || [...this.away.values()].some((a) => a.client.id === id)) return;
    this.chatLog.drop(id);
    this.chatCurrent.delete(id); this.chatShown.delete(id);
    this.chatConv.delete(id);
    this.chatFocusSent.delete(id);
    for (const a of this.hostAddons) a.closed?.(id);
  }

  /** The other pages of an answer's person that are in its chat and answer nothing of their own. */
  private elsewhere(t: Turn): Client[] {
    const chat = this.chatCurrent.get(t.window);
    return !chat ? [] : [...this.clients.values()].filter((c) => {
      const its = this.chatCurrent.get(c.id) ?? this.chatShown.get(c.id);
      if (c.id === t.window || its?.id !== chat.id || its.dir !== chat.dir || c.actor?.kind !== "human" || c.info.inProcess || c.scoped || this.turns.of(c.id)) return false;
      const n = this.named(c);
      return samePerson(t.person, n.name) && t.who === n.id;
    });
  }

  /**
   * The conversation with the AI goes to the page that asks now, from another page of the person's that had it, whichever chat that one shows by now: one
   * page holds it at a time, so that it has everything. An AI that keeps the chat itself (Claude Code, Codex) takes it up again by its own name for it,
   * which it can once no page holds it.
   */
  private handOver(asks: Client, key: string): void {
    const to = asks.id, me = this.named(asks);
    for (const c of this.clients.values()) {
      if (c.id === to || c.actor?.kind !== "human" || this.chatConv.get(c.id) !== key || this.turns.of(c.id) || this.chat.windowState(c.id)?.running) continue;
      const n = this.named(c);
      if (!samePerson(me.name, n.name) || me.id !== n.id) continue;
      if (this.chat.keepsItself(c.id) || this.chat.hasConversation(to)) this.chat.drop(c.id, true, false);
      else if (this.chat.hasConversation(c.id)) {
        const before = new Map([...this.clients.values()].map((x) => [x.id, this.designIdOf(x)]));
        // The chat's own agent works where it is asked; another one that follows that window goes on doing so.
        for (const x of this.clients.values()) if (x.follow === c.id && x.ofChat !== undefined && this.chat.placeOf(x.ofChat) === c.id) {
          x.follow = to;
          if (x.actor && this.agentWindows.get(x.actor.id) === c.id) this.agentWindows.set(x.actor.id, to);
        }
        this.chat.handTo(c.id, to);
        this.announce(before);
      }
      this.chatConv.delete(c.id);
      this.chatFocusSent.delete(c.id);
    }
  }

  /** And they show it with its answer as it comes (Q0250), from the moment it is asked. */
  private showElsewhere(t: Turn): void {
    for (const c of this.elsewhere(t)) {
      this.chatCurrent.set(c.id, { ...this.chatCurrent.get(t.window)! });
      t.readers.add(c.id);
      this.send(c, { event: "chat", data: resumeOf(t) });
    }
  }

  private readonly rows = new WeakMap<object, Row>();
  /** The window whose next AI begins now: the conversation with the one before ends, and a page that is away keeps its place. */
  private handsOn: string | undefined;
  /** The next AI of a message that calls several answers, with what was said before it (Q0450). One that can't any more says so and is passed over. False: that was the last one. */
  private nextInRow(t: Turn, p: Methods["chat.send"]["params"], row: Row): boolean {
    // Also for a page that is away: a new chat has a file since the answer before.
    if (t.chat.dir) this.chatCurrent.set(t.window, { dir: t.chat.dir, id: t.chat.id });
    for (let at = row; ; ) {
      const [to, ...next] = at.next, c = this.at(t.window);
      if (!to || !c?.actor) return false;
      at = { ...at, n: at.n + 1, next, me: to.called };
      const ps = { ...p, ai: to.ai, called: to.called };
      const over = (ended: string) => {
        this.toPages(t, { type: "error", text: ended });
        if (t.chat.dir) try {
          const now = host.now(), { asked } = t;
          appendExchange(t.chat.dir, t.chat.id, { at: now, by: t.person, model: "", question: t.question, answer: "", tools: [], ended, ...(asked ? { asked } : {}), called: to.called, calledAi: to.ai, follows: at.n }, undefined, t.who);
          this.turns.forget(t); // the saved chat has all of it
        } catch (x) {
          console.error(`Qixi: a chat couldn't be saved: ${(x as Error).message}`);
        }
      };
      // Paused, full or signed out since the message was sent: that holds for all who are left.
      try {
        this.checkAccess(c, "chat.send", ps);
      } catch (e) {
        over(`${notAskedOf([to, ...next].map((x) => x.called))} ${(e as Error).message}`);
        return false;
      }
      this.rows.set(ps, at);
      if (this.clients.has(t.window)) this.agentsMove(t.window);
      this.handsOn = t.window;
      try {
        this.as(c, () => this.handlers["chat.send"](ps, c as Client & { actor: Actor }));
        return true;
      } catch (e) {
        over(`${to.called} didn't answer: ${withoutAsk((e as Error).message)}`);
      } finally {
        this.handsOn = undefined;
      }
    }
  }

  /** The pages that show an answer hear it; a card goes to every window of the chat already (fanOut). */
  private toPages(t: Turn, e: ChatEvent): void {
    for (const id of new Set([t.window, ...(e.type === "permission" || e.type === "permission_done" ? [] : t.readers)])) {
      const c = this.clients.get(id);
      if (c) this.send(c, { event: "chat", data: e });
    }
  }

  /**
   * The answer a window should show: of its chat, or, when it hasn't chosen one (a page that was loaded again, another tab), the one its person
   * waits for: the one the page itself asked (`ask`), then one that is being given, then the newest that ended with nobody there.
   */
  private turnFor(c: Client, ask?: string): Turn | undefined {
    if (c.actor?.kind !== "human" || c.info.inProcess || c.scoped) return undefined;
    const n = this.named(c), key = isAsk(ask) ? askedKey(ask) : undefined, chosen = this.chatCurrent.get(c.id);
    const mine = this.turns.all().filter((t) => samePerson(t.person, n.name) && t.who === n.id);
    if (!mine.length) return undefined;
    const isIt = (t: Turn) => key !== undefined && t.asked === key;
    let of = mine;
    if (chosen) of = mine.filter((t) => (t.running && t.window === c.id) || (t.chat.id === chosen.id && (t.chat.dir === undefined || chosen.dir === undefined || t.chat.dir === chosen.dir)));
    else {
      const cur = this.currentChat(c), here = placeKey(this.whereKnown(c)), homes = this.chatHomes(c);
      // One that was seen already only for the page that asked it, loaded again where it was asked.
      of = mine.filter((t) => (t.running || t.unseen || (isIt(t) && t.place === here)) && (isIt(t) || !this.clients.has(t.window) || t.chat.id === cur?.id || t.place === here)
        && (isIt(t) || t.chat.dir === undefined || homes.some((h) => h.dir === t.chat.dir)));
    }
    return of.sort((x, y) => Number(isIt(y)) - Number(isIt(x)) || Number(y.running) - Number(x.running) || (y.over ?? 0) - (x.over ?? 0)).at(0);
  }

  /** Whether a question reached Qixi: it is being answered, or was. */
  private arrived(c: Client, ask: string): boolean {
    const key = askedKey(ask), n = this.named(c);
    if (this.turns.all().some((t) => t.asked === key && samePerson(t.person, n.name) && t.who === n.id)) return true;
    // Newest first; a question that was on its way when the line went is among the last of one of a few chats.
    return this.chatHomes(c).some((h) => h.dir && existsSync(h.dir) && listChats(h.dir, n, undefined, this.strictly(c)).slice(0, 10).some((m) => readChat(h.dir!, m.id).slice(-30).some((x) => x.asked === key)));
  }

  /** Questions on the disk that a stop of the server cut off: their chats say so. */
  private readonly askedStore: AskedStore;
  private lookedForCutOff = false;
  private sayCutOff(): void {
    if (this.lookedForCutOff || !this.workspace) return;
    this.lookedForCutOff = true;
    const kb = this.workspace;
    for (const { id, asked: a } of this.askedStore.cutOff(kb, (x) => this.turns.running().some((t) => t.id === x))) {
      try {
        const dir = join(kb, a.dir), at = host.now(), why = `${ENDED.restart}${a.next?.length ? ` ${notAskedOf(a.next)}` : ""}`;
        // Its chat was deleted meanwhile, or the file isn't one of ours.
        if (!isInside(dir, kb) || !isChatId(a.chat) || readIndex(dir).chats.some((m) => m.id === a.chat && m.trashed)) {
          this.askedStore.done(id);
          continue;
        }
        const x: ChatExchange = { at, by: a.person, model: a.model, question: a.question, answer: "", tools: [], ...(a.app ? { app: a.app } : {}), ...(a.design ? { design: a.design } : {}), ...(a.item ? { item: a.item } : {}), ...(a.place ? { place: a.place } : {}), ...(a.window ? { window: a.window } : {}), ended: why, ...(a.asked ? { asked: a.asked } : {}), ...(a.follows ? { follows: a.follows } : {}) };
        // Saved in the moment it was stopped, and only the note of it stayed.
        if (!a.asked || !readChat(dir, a.chat).some((y) => y.asked === a.asked && y.follows === a.follows)) appendExchange(dir, a.chat, x, a.cell, a.who);
        this.askedStore.done(id);
        this.turns.addOver({ id, person: a.person, who: a.who, window: "", readers: new Set(), chat: { id: a.chat, dir }, place: undefined, question: a.question, attachments: [], asked: a.asked, ...(a.follows ? { follows: a.follows } : {}), events: [{ type: "error", text: why }], size: 0, running: false, why, savedAt: at, unseen: true, over: Date.now() });
      } catch (e) {
        console.error(`Qixi: a chat couldn't be told that its answer was cut off: ${(e as Error).message}`);
      }
    }
  }

  /** Each window's exchanges since its chat started, for the person's other chats (D0291). */
  private chatLog = new ChatWindowLog();

  /** An agent wants what only its person can allow: a card in their chat, waited for. Throws unless they say yes. */
  private async askItsPerson(c: Client, card: { tool: string; title: string; detail?: string; reason?: string }): Promise<void> {
    const who = personOf(c.actor!);
    const mine = [...this.clients.values()].filter((x) => x.actor?.kind === "human" && personOf(x.actor) === who);
    // The chat's window, also when its page is away just now (Q0250): the card waits there for whoever comes back.
    const own = this.ownWindow(c), its = own === undefined ? undefined : this.at(this.nowIn(own));
    const window = (its?.actor?.kind === "human" && personOf(its.actor) === who ? its : undefined) ?? mine.sort((x, y) => y.active - x.active)[0];
    if (!window) throw new Error("Not done: this needs your person's yes in Qixi's chat, and they have no Qixi window open. Ask them to open one");
    const r = await this.chat.askPerson(window.id, who, { from: "The agent", ...card }, { asker: c.id, ...(c.info.inProcess ? { own: true } : {}) });
    if (r.answer === "cancelled") throw new Error("Not done: nobody answered the card in the chat. Tell your person what you need and why");
    if (r.answer !== "allow") throw new Error(`Not done: ${r.by ?? "your person"} said no in the chat. Don't try another way to get it; ask what they'd like instead`);
  }

  /** The window a caller chats from: a person's own connection, or the window an agent follows (D0189). */
  private ownWindow(c: Client): string | undefined {
    return c.actor?.kind === "human" ? c.id : c.follow;
  }

  /** What a window has open, in words (D0290): its own design (never the one a window with none falls back to), or what a host add-on's app shows. */
  private windowOpen(c: Client): { open?: string; designId?: string } {
    if (c.designId) {
      const od = this.opened.get(c.designId);
      return { open: `design "${od?.design.label ?? c.designId}" (\`${c.designId}\`)`, designId: c.designId };
    }
    for (const a of this.hostOn()) {
      const w = a.window?.(c.id);
      if (w) return { open: w };
    }
    return {};
  }

  /** A window of this person's own that may still be here: not one of a removed person of the same name, about to close. */
  private windowOf = (c: Client, person: string): boolean => !c.info.inProcess && c.actor?.kind === "human" && c.actor.id === person && !!this.standing(c);

  /**
   * `person`'s chat windows (D0290): their own connections (not agents, not in-process), except `except` (the caller's
   * own window). Never another person's: this is the only list chat.recent reads windows from.
   */
  private chatWindows(person: string, except?: string): ChatWindowInfo[] {
    const out: ChatWindowInfo[] = [];
    for (const c of this.clients.values()) {
      if (c.id === except || !this.windowOf(c, person)) continue;
      const st = this.chat.windowState(c.id), log = this.chatLog.get(c.id);
      const last = log?.pending ?? (log?.exchanges.length ? { question: log.exchanges.at(-1)!.question, at: log.exchanges.at(-1)!.at } : undefined);
      out.push({
        window: windowHandle(c.id),
        app: c.app ?? (c.designId ? "zhinu" : "window"),
        ...this.windowOpen(c),
        working: !!st?.running,
        exchanges: log?.exchanges.length ?? 0,
        ...(last ? { lastQuestion: oneLine(last.question, 200), lastAt: last.at } : {}),
        ...(st ? { model: st.model } : log?.exchanges.length ? { model: log.exchanges.at(-1)!.model } : {}),
      });
    }
    return out;
  }

  /** Read-only (D0291): one of the person's windows' recent exchanges, or their own exchanges in a saved chat. */
  private chatRecent(client: Client & { actor: Actor }, p: { window?: string | undefined; design?: string | undefined; kb?: boolean | undefined; item?: string | undefined; limit?: number | undefined }): ChatRecent {
    const person = personOf(client.actor);
    const n = Math.max(1, Math.min(20, Math.floor(p.limit ?? 5)));
    if ([p.window, p.design, p.kb, p.item].filter((x) => x !== undefined && x !== false).length !== 1) throw new Error("Give one of: window (a handle from chat.windows), design (a design id), item (a Niulang item id) or kb: true");
    const readBy = { actor: client.actor.id, ...(client.actor.kind === "agent" ? { model: client.actor.model, ...(client.actor.onBehalfOf ? { onBehalfOf: client.actor.onBehalfOf } : {}) } : {}), at: host.now() };
    if (p.window !== undefined) {
      const h = p.window.trim().toLowerCase();
      // Only among the person's own windows (the caller's included: reading your own chat is harmless): another
      // person's window gets the same answer as one that doesn't exist.
      const mine = [...this.clients.values()].filter((c) => this.windowOf(c, person) && h.length >= 4 && c.id.startsWith(h));
      if (mine.length !== 1) throw new Error(mine.length ? `More than one of your windows starts with ${h}: give more of its handle` : `No window ${p.window} of yours is open (chat.windows lists them; a closed window's chat is in its saved transcript: give design or kb)`);
      const c = mine[0]!, log = this.chatLog.get(c.id)?.exchanges ?? [];
      const app = c.app ?? (c.designId ? "zhinu" : "window"), handle = windowHandle(c.id);
      return {
        source: { window: handle, app, ...this.windowOpen(c) },
        exchanges: log.slice(-n).map((x) => ({ ...x, window: handle, app })),
        total: log.length,
        readBy,
      };
    }
    if (!this.workspace) throw new Error("This server keeps no knowledge base, so there are no saved chats; read a window instead");
    let dir: string | undefined;
    let cell: CellFilter;
    if (p.item !== undefined) {
      // A Niulang item's chat (D0316): its home as the add-on gives it for a window showing the item.
      const home = this.itemChatHome(p.item);
      if (!home) throw new Error(`No saved chat for item ${p.item}`);
      ({ dir, cell } = home);
    } else if (p.kb) {
      if (!isKb(this.workspace)) throw new Error("The folder isn't a knowledge base, so it has no chat of its own; give a cell");
      dir = join(this.workspace, "chat");
      cell = undefined; // every chat in chat/ (Q0019: none is filed under a cell)
    } else if (this.chatsInKb()) {
      // Every chat is in chat/ (D0468) and belongs to no cell (Q0019): the ones that touched this cell, by its id or folder.
      const d = designDir(this.workspace, p.design!);
      const folder = d ? boardsHome(d)?.cell : undefined;
      dir = join(this.workspace, "chat");
      cell = this.touchNames(p.design!, folder);
    } else {
      const d = designDir(this.workspace, p.design!);
      if (!d) throw new Error(`No saved chat for design ${p.design}`);
      const b = boardsHome(d);
      // From kbSchemaVersion 5 a cell's chats are in the knowledge base's chat/, naming the cell (D0468).
      ({ dir, cell } = b ? { dir: join(b.kb, "chat"), cell: b.cell } : { dir: join(d, "chat"), cell: undefined });
    }
    // Every chat in that folder (D0315) that is this place's (D0468), the person's own exchanges only (D0290 §2).
    const all = readAll(dir, this.named(client, person), cell).filter((x) => x.note === undefined); // notes to oneself are no agent's to read (Q0450)
    return {
      source: { ...(p.item !== undefined ? { item: p.item } : p.kb ? { kb: true } : { designId: p.design! }), transcript: relKey(this.workspace, dir) },
      exchanges: all.slice(-n).map((x) => forReading(x, dir, this.workspace)),
      total: all.length,
      readBy,
    };
  }

  /**
   * The chat each window is in (D0315): a folder (absolute) and the chat's id there. `fresh`: started with New chat (or
   * a first question), nothing saved yet; `dir` then comes from where the first question is asked. No entry: the
   * person's latest chat in the window's own home.
   */
  private chatCurrent = new Map<string, { dir?: string; id: string; fresh?: boolean; title?: string }>();
  /** The saved chat a page was given that has chosen none (`chat.history`). */
  private readonly chatShown = new Map<string, { dir: string; id: string }>();
  /** Which chat each window's agent conversation is about, so switching chats starts the other one's. */
  private chatConv = new Map<string, string>();
  /** The last "where the person is" line each window's conversation was told (D0447): sent again only when it changes. */
  private chatFocusSent = new Map<string, string>();
  /** The chat each person was last in, per design or item (D0447; `FollowedChats`), made when first needed. */
  private followedStore: FollowedChats | undefined;
  private get chatFollowed(): FollowedChats {
    return (this.followedStore ??= new FollowedChats(this.configDir, this.workspace ?? ""));
  }

  /** Whether every chat is in the knowledge base's chat/, each naming its cell (D0468, kbSchemaVersion 5). */
  private chatsInKb(): boolean {
    if (!this.workspace) return false;
    try {
      return Number((JSON.parse(readFileSync(join(this.workspace, KB_CONFIG_PATH), "utf8")) as { kbSchemaVersion?: number }).kbSchemaVersion ?? 1) >= CHAT_LAYOUT_KB_VERSION;
    } catch {
      return false;
    }
  }

  /** A cell's name, from its folder, when it is under projects/ and every chat is in chat/ (D0468). */
  private chatCellOf(cellDir: string): string | undefined {
    if (!this.workspace || !this.chatsInKb()) return undefined;
    return relKey(this.workspace, cellDir).startsWith(`${PROJECTS_DIR}/`) ? cellNameOf(cellDir) : undefined;
  }

  /** How a client names a home (chat.list, chat.open, …): its folder before D0468; `chat` / `chat#<cell>` after. */
  private homeKey(h: ChatHome): string {
    if (h.cell === undefined) return h.dir && this.workspace ? relKey(this.workspace, h.dir) : "";
    return h.cell === null ? "chat" : `chat#${h.cell}`;
  }

  /** Whether chat `id` in `dir` is one of home `h`'s (D0468: same folder, and the cell it names). */
  private inHome(h: ChatHome, dir: string | undefined, id: string): boolean {
    if (!dir || h.dir !== dir) return false;
    if (h.cell === undefined) return true;
    const m = findChat(dir, id);
    const cells = h.cell === null ? null : typeof h.cell === "string" ? [h.cell] : h.cell;
    return !!m && (cells === null ? !m.item && !m.cells?.length : cells.some((x) => m.item === x || touches(m.cells, x)));
  }

  /**
   * The knowledge base's chat folder (D0226), whatever is open. From kbSchemaVersion 5 every chat is there (D0468), and
   * since Qixi Q0019 a chat belongs to no cell: this is every chat, the one list of every window in both apps.
   */
  private kbHome(): ChatHome | undefined {
    return this.workspace && isKb(this.workspace) ? { kind: "kb", label: "Knowledge base", dir: join(this.workspace, "chat"), ensure: () => join(this.workspace!, "chat") } : undefined;
  }

  /** The add-on whose app a window is (Niulang's, by hello `app`), if it isn't Zhinü's own. */
  private appAddon(c: Client) {
    return c.app && c.app !== "zhinu" ? this.hostOn().find((a) => a.manifest.app === c.app) : undefined;
  }

  /**
   * Where a window's chats are kept (D0057, D0226, D0316): a Niulang window's with its open item (the add-on says
   * where), a Zhinü window's with its design; nothing open (or no workspace for it), none: the knowledge base's then.
   */
  private ownHome(c: Client): ChatHome | undefined {
    if (!this.workspace) return undefined;
    const ws = this.workspace;
    if (c.app && c.app !== "zhinu") {
      const h = this.appAddon(c)?.chatHome?.(c.id);
      if (!h) return undefined;
      const dir = isAbsolute(h.dir) ? h.dir : join(ws, h.dir);
      if (relKey(ws, dir).startsWith("..")) return undefined;
      // The add-on names the item's old chat folder (<cell>/mechanical/chat); from kbSchemaVersion 5 it is chat/ (D0468).
      const cell = this.chatCellOf(dirname(dirname(dir)));
      if (cell) return { kind: "item", id: h.id, label: h.label, dir: join(ws, "chat"), ensure: () => join(ws, "chat"), cell };
      return { kind: "item", id: h.id, label: h.label, dir, ensure: () => dir };
    }
    const d = this.openOf(c)?.design;
    if (!d) return undefined;
    const known = designDir(ws, d.id);
    if (this.chatsInKb()) {
      // A design cell's chats are in chat/, naming the cell (D0468); one not saved yet is named once it has a folder.
      const cell = known ? this.chatCellOf(itemDir(known)) : undefined;
      if (cell) return { kind: "design", id: d.id, label: d.label, dir: join(ws, "chat"), ensure: () => join(ws, "chat"), cell };
      if (!known) {
        let made: string | undefined;
        const folder = () => (made ??= this.folderFor(d));
        return {
          kind: "design", id: d.id, label: d.label,
          ensure: () => (this.chatCellOf(itemDir(folder())) ? join(ws, "chat") : join(folder(), "chat")),
          ensureCell: () => this.chatCellOf(itemDir(folder())),
        };
      }
    }
    return { kind: "design", id: d.id, label: d.label, ...(known ? { dir: join(known, "chat") } : {}), ensure: () => join(this.folderFor(d), "chat") };
  }

  /** The names a chat's lines and a part's Design field may have for a cell (its id, the ones from before Qixi Q0084, its folder). */
  private touchNames(id: string, folder?: string, index = this.workspace ? cellIndex(this.workspace) : []): string[] {
    const c = this.workspace ? resolveCell(this.workspace, id, index) : undefined;
    return [...new Set([id, ...(c ? cellNames(this.workspace!, c, index) : []), ...(folder ? [folder] : [])])];
  }

  /** A Niulang item's chats (for chat.recent): chat/ filtered by the cell (D0468), or its own folder before. */
  private itemChatHome(item: string): { dir: string; cell: CellFilter } | undefined {
    if (!this.workspace) return undefined;
    let dir: string | undefined;
    for (const c of this.clients.values()) {
      const h = this.appAddon(c)?.chatHome?.(c.id);
      if (h?.id === item) dir = isAbsolute(h.dir) ? h.dir : join(this.workspace, h.dir);
    }
    // No window shows it now: the usual place (Niulang D0058).
    if (!dir) {
      if (!isChatId(item)) return undefined;
      const it = isKb(this.workspace) ? resolveCell(this.workspace, item)?.dir : undefined;
      // No cell of that id: where one of its name is, or was before folders ended in `.cell` (Qixi Q0577).
      const top = join(this.workspace, "projects"), places = it ? [join(this.workspace, it)] : [join(top, `${item}${CELL_EXT}`), join(top, item, `${item}${CELL_EXT}`), join(top, item, item)];
      dir = join(places.find((p) => existsSync(p)) ?? places[0]!, "mechanical", "chat");
    }
    const cell = this.chatCellOf(dirname(dirname(dir)));
    if (cell) return { dir: join(this.workspace, "chat"), cell };
    return existsSync(dir) ? { dir, cell: undefined } : undefined;
  }

  /** Only the chats a person wrote: for everyone but an owner (chat-folder.ts, listChats). */
  private strictly(c: Client): boolean {
    return this.standing(c)?.level !== "owner";
  }

  /** The person's connections showing the chat window `from` is in (Qixi Q0015: its permission cards go to all of them). */
  private sameChat(from: string): Client[] {
    const srcActor = this.at(from)?.actor;
    if (!srcActor) return [];
    const who = personOf(srcActor);
    const chat = this.chatCurrent.get(from)?.id;
    return [...this.clients.values()].filter((c) => {
      if (c.actor?.kind !== "human" || personOf(c.actor) !== who) return false;
      const w = this.chatWindowOf(c);
      return c.id === from || w.id === from || (!!chat && this.chatCurrent.get(w.id)?.id === chat);
    });
  }

  /** Whether somebody's pictures may go there: they allowed that host (D0144), or said OK to that service (Q0420), which the chat asks for before anything goes to it. */
  private picturesOk(who: Named, host: string, ai: ChatRoute | undefined): boolean {
    const to = ai && this.chat.picturesGoTo(ai);
    return this.consent.allowed(who, "images", host) || (!!to && (this.safety.agreed(who, to.id) || to.id === this.chat.goesTo(ai)?.id));
  }

  /** What people here said once (Q0420): the gate's, which on a server with several knowledge bases knows it from the front. */
  private readonly safety: SafetyStore;
  private safetyChanged = (): void => {
    this.chat.holdBack();
    // Blocked, or no more: the rooms look different to that person.
    this.broadcast("rooms", { room: "" });
    this.callsOfOwn?.okChanged();
  };
  /** Whom somebody's agent wanted to call in a room, by the person: Your account asks them (chat.status). Until Qixi starts again; the agent's next try brings it back. */
  private readonly wanted = new Map<string, Map<string, AiAsk>>();
  private readonly wantedTold = new Map<string, { at: number; of: Set<string> }>();
  /** For `safety.*` and `report.*`, where this session is the whole server (safety/host.ts). */
  private safetyHost(): SafetyHost {
    const g = this.gate, on = !!g?.signIn && !!g.reports, people = () => (on ? g!.store.people().map(({ name, id }) => ({ name, id })) : []);
    return {
      safety: this.safety, ...(on ? { reports: g!.reports } : {}), named: (name) => (g?.signIn ? g.store.named(name) : { name }), people, here: people, kb: { id: "" },
      admins: () => (on ? g!.store.people().filter((p) => p.level === "owner") : []), operator: g?.server?.operator, ...(g?.rulesLater ? { rulesLater: true as const } : {}), rooms: (_kb, f) => f(this.discordRooms()), tell: (f) => this.notices?.tell(f),
    };
  }

  /** Whose AI works for a call: the one its person's chat uses (its chat's own agent: the one that agent is, which a message may have called), and none when that has none. Nobody's window: this computer's own. */
  private aiOf(c: Client): ChatRoute {
    const w = this.chatWindowOf(c);
    if (w.actor?.kind !== "human") return this.mayStart(c, this.chat.computer());
    const route = (c.ofChat !== undefined ? this.chat.aiOfAgent(c.ofChat) : undefined) ?? this.chat.routeOf(w.id);
    if (!route) throw new Error(this.chat.whyNone(w.id));
    return this.mayStart(c, route);
  }
  /** Claude Code on the server's computer is started by no browser that isn't confirmed, nor by a program whose key was made in one (Q0572, access/new-browser.ts). */
  private mayStart(c: Client, route: ChatRoute): ChatRoute {
    if (!route.access && startsClaudeCode(route.config) && this.isNew(c)) throw new Error(notConfirmed(c.access?.via === "key"));
    return route;
  }

  /** The window that chats: a person's own connection, or (an agent) the window it follows. */
  private chatWindowOf(c: Client): Client {
    const w = this.ownWindow(c);
    return (w && this.at(this.nowIn(w))) || c;
  }

  /**
   * The homes a window may open chats from. A knowledge base with every chat in chat/ (D0468): that one folder, the
   * same for every window and app (Qixi Q0019: the chat isn't tied to a cell). Before (a folder of designs, an old
   * layout): the window's own, then the knowledge base's.
   */
  private chatHomes(c: Client): ChatHome[] {
    const kb = this.kbHome();
    if (kb && this.chatsInKb()) return [kb];
    const own = this.ownHome(c);
    return [...(own ? [own] : []), ...(kb && (!own || this.homeKey(kb) !== this.homeKey(own)) ? [kb] : [])];
  }

  /**
   * The chat a window is in: the one it chose (kept when the cell changes, D0447, Q0019), else, for a window that hasn't
   * chosen one (a new window, a reload), the chat this person was last in on the cell it opens (D0447's followed chat),
   * or the newest chat that touched that cell; nothing open, their newest chat. None of those: a new chat. Only where a
   * new window starts; the list is the same everywhere (Q0019).
   */
  private currentChat(c: Client): { dir?: string; id: string; fresh?: boolean; title?: string } | undefined {
    const homes = this.chatHomes(c);
    const cur = this.chatCurrent.get(c.id);
    const person = c.actor ? personOf(c.actor) : undefined, who = person === undefined ? undefined : this.named(c, person);
    const home = homes[0];
    const w = this.whereKnown(c);
    const key = person ? placeKey(w) : undefined;
    if (cur && (cur.fresh || (cur.dir && findChat(cur.dir, cur.id)))) {
      // Remembered for this cell too, so a reload on it finds the chat even before anything is asked on it (review fix 5).
      if (cur.dir && key && person) this.chatFollowed.set(person, key, { dir: cur.dir, id: cur.id });
      return cur;
    }
    // In chat/ (Q0019) a cell's newest chat is the newest that touched it (by its id or folder); before, the home's own.
    const inKb = this.chatsInKb();
    const own = inKb ? this.ownHome(c) : undefined;
    const here = w.design ?? w.item;
    const touched: CellFilter = !inKb ? home?.cell : here ? this.touchNames(here, typeof own?.cell === "string" ? own.cell : undefined) : undefined;
    const latest = home?.dir && existsSync(home.dir) ? listChats(home.dir, who, touched, this.strictly(c))[0] : undefined;
    // Kept under the cell's name from before Qixi Q0084 too.
    const f = key && person ? (this.chatFollowed.get(person, key) ?? (here ? this.touchNames(here).map((n) => this.chatFollowed.get(person, key.replace(here, () => n))).find((x) => x) : undefined)) : undefined;
    // Only a chat they may see: they may not be an owner any more, or another person than who had the name.
    const followed = f && listChats(f.dir, who, undefined, this.strictly(c)).find((m) => m.id === f.id);
    if (f && followed && (!latest || followed.last >= latest.last)) return { dir: f.dir, id: f.id };
    return latest && home?.dir ? { dir: home.dir, id: latest.id } : undefined;
  }

  /** Where a window is now, as the server knows it (D0447): its app and open design or item, by id and name. */
  private whereKnown(c: Client): Where {
    const app = c.app ?? (c.designId || this.design ? "zhinu" : undefined);
    if (c.app && c.app !== "zhinu") {
      const h = this.appAddon(c)?.chatHome?.(c.id);
      return { app, ...(h ? { item: h.id, place: h.label } : {}) };
    }
    const d = this.openOf(c)?.design;
    return { app, ...(d ? { design: d.id, place: d.label } : {}) };
  }

  /** The window's current chat's exchanges (D0057, D0315): what its chat shows on open. */
  private chatHistory(client: Client): ChatExchange[] {
    const c = this.chatWindowOf(client);
    const cur = this.currentChat(c);
    return cur?.dir && !cur.fresh ? readChat(cur.dir, cur.id) : [];
  }

  /**
   * The window's homes, plus the folder of a chat it carried over from another design or item while that chat is its
   * current one (D0447 review fix 4): listed in ☰ so it can be found, renamed and deleted from here. Its kind, id and
   * name come from the exchanges that say where they were asked (else the folder).
   */
  private listedHomes(c: Client): ChatHome[] {
    const homes = this.chatHomes(c);
    const cur = this.chatCurrent.get(c.id);
    if (!cur?.dir || cur.fresh || homes.some((h) => this.inHome(h, cur.dir, cur.id)) || !findChat(cur.dir, cur.id)) return homes;
    const first = readChat(cur.dir, cur.id).find((x) => x.design || x.item);
    const dir = cur.dir;
    // In chat/ (D0468) the carried chat's home is the cell it names (none: the knowledge base's own).
    const named = this.chatsInKb() && dir === join(this.workspace ?? "", "chat") ? { cell: findChat(dir, cur.id)?.item ?? null } : {};
    if (named.cell === null) return [...homes, ...(homes.some((h) => h.kind === "kb") ? [] : this.kbHome() ? [this.kbHome()!] : [])];
    const carried: ChatHome = { kind: first?.item ? "item" : "design", ...(first?.design || first?.item ? { id: (first.design ?? first.item)! } : {}), label: first?.place ?? first?.design ?? first?.item ?? named.cell ?? relKey(this.workspace ?? "", dir), dir, ensure: () => dir, ...named };
    return [...homes, carried];
  }

  /**
   * One list of the person's chats, newest first (Qixi Q0019): every chat of the window's homes (in a knowledge base, all
   * of chat/: the same in every window and both apps), each with the cells it touched. `here`: the open cell, for the
   * list's "This cell" filter.
   */
  private chatList(client: Client & { actor: Actor }, query?: string): ChatList {
    const c = this.chatWindowOf(client), ws = this.workspace;
    const person = this.named(client);
    const listed = ws ? this.listedHomes(c) : [];
    const seen = new Set<string>();
    const chats = listed.flatMap((h) => {
      if (!h.dir || !existsSync(h.dir)) return [];
      const dir = h.dir;
      return listChats(dir, person, h.cell, this.strictly(client)).filter((m) => (seen.has(`${dir}\u0000${m.id}`) ? false : (seen.add(`${dir}\u0000${m.id}`), !query || chatMatches(dir, m, query))));
    }).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0)).map(summaryOf);
    const cur = this.currentChat(c);
    const meta = cur?.dir && !cur.fresh ? findChat(cur.dir, cur.id) : undefined;
    const w = this.whereKnown(c);
    const hereId = w.design ?? w.item;
    // The open cell's folder too (batch 32 review fix): a chat migrated from v3 knows its cell by folder only.
    const own = this.chatsInKb() ? this.ownHome(c) : undefined;
    const hereFolder = typeof own?.cell === "string" ? own.cell : undefined;
    return {
      chats,
      ...(cur && ws && cur.dir && !cur.fresh ? { current: { id: cur.id, ...(meta ? { title: meta.title, titleBy: meta.titleBy } : {}) } } : {}),
      ...(w.place || hereId ? { here: { ...(hereId ? { id: hereId } : {}), name: w.place ?? hereId!.replace(/^my\//, ""), ...(hereFolder ? { folder: hereFolder } : {}) } } : {}),
    };
  }

  /**
   * The folder of chat `id` among the window's homes (Q0019: chats are named by id alone), only one the person's list
   * shows (their own, or a legacy chat): another person's id opens nothing, as it lists nothing.
   */
  private chatDirOf(c: Client, id: string): string {
    if (!this.workspace) throw new Error("This server keeps no knowledge base, so there are no saved chats");
    if (typeof id !== "string" || !isChatId(id)) throw new Error(`Not a chat id: ${String(id)}`);
    const person = c.actor ? this.named(c) : undefined;
    for (const h of this.listedHomes(c)) if (h.dir && existsSync(h.dir) && listChats(h.dir, person, h.cell, this.strictly(c)).some((m) => m.id === id)) return h.dir;
    throw new Error(`No chat ${id} (chat.list lists them)`);
  }

  /** A new design in the workspace (D0039), optionally built by `build` before anyone sees it. */
  private async createDesign(name: string, client: Client & { actor: Actor }, build?: (e: Engine) => void, from?: { project: Project; ref: string }, inProject?: string, open = true, inLibrary?: { library: string; folder?: string }, importedHash?: string, group = false): Promise<{ designId: string; shown?: ShownTo }> {
    if (!this.workspace) throw new Error("This server doesn't keep a knowledge base, so it can't create cells");
    const clean = name.trim();
    if (!clean) throw new Error("Give the cell a name");
    if (inLibrary && inProject) throw new Error("A cell goes in a project or in a library, not both");
    if (inLibrary && !isKb(this.workspace)) throw new Error("Cells are made in a library only in a knowledge base");
    // The folder is a slug of the name (batch 26 d9, D0471: "Tube preamp" → tube-preamp, as mockup M1 §2 draws it; it
    // was the name as typed), made unique; the typed name stays the cell's name. In a library a folder may be given
    // as it is (a bench `<part>-tb-<test>`, D0514, keeps the part's spelling so a sort by name keeps them together).
    const base = inLibrary?.folder ?? cellFolderName(clean);
    let folder = base;
    if (inLibrary?.folder && nameTaken(this.workspace, folder)) throw new Error(`A cell folder ${folder} already exists in this knowledge base: give another test name`);
    for (let i = 2; nameTaken(this.workspace, folder); i++) folder = `${base}-${i}`;
    const rootFile = `${folder.replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").toLowerCase() || "design"}.kicad_sch`;
    let project = Project.parse({
      schemaVersion: SCHEMA_VERSION, name: clean, rootFile, warnings: [], provenance: {},
      sheets: { [rootFile]: { file: rootFile, uuid: randomUUID(), libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], paper: { x: 297, y: 210 } } },
    });
    let history = [{ batch: 1, from: host.now(), to: host.now(), actor: client.actor, changes: [{ text: from ? `imported "${clean}" from ${from.ref}` : `created design "${clean}"` }] }];
    // Imported from another tool: its content, marked imported (D0016, D0059).
    if (from) project = markImported(Project.parse({ ...from.project, name: clean, rootFile: from.project.rootFile }), client.actor, host.now(), from.ref);
    // Built completely before it opens, so clients never see half of it (e.g. a netlist being drawn).
    if (build) {
      const e = new Engine(project, host);
      build(e);
      project = e.state;
      history = [...history, ...batchTransactions(e.log, e.state, 2)];
    }
    // In the project asked for, else straight under projects/ (Qixi Q0577); `group`: in a folder of its own name, for others to stand beside it.
    if (inLibrary) newLibraryItemPath(this.workspace, inLibrary.library, folder);
    else if (isKb(this.workspace)) newItemPath(this.workspace, folder, { ...(inProject ? { project: inProject } : {}), group, title: clean, ...madeBy(client.actor), now: host.now() });
    const made = ownDesignDir(this.workspace, folder);
    // Its id in its README from the start (Qixi Q0084): it stays when the folder is renamed. Who made it too: one straight under projects/ has no project that says so (Q0577).
    if (isKb(this.workspace) && !existsSync(join(itemDir(made), "README.md"))) writeCellMeta(itemDir(made), { id: folder, title: clean, ...(importedHash ? { [IMPORTED_HASH]: importedHash } : {}), provenance: cellMadeBy(client.actor, host.now()) });
    writeProjectDir(made, saveProject(project, history));
    // Said here, once it is whole: the folder watch sees a new project's folder before the cell in it, and then nothing (batch 45).
    const cellDir = cellOfDesignDir(relative(this.workspace, made).replace(/\\/g, "/"));
    if (cellDir) this.broadcast("kbChanged", { paths: [`${cellDir}/README.md`], items: { created: [cellDir], removed: [] } });
    // Not opened (batch 30 e6, D0500): the person's Add a cell… only adds it to the Workspace; no window moves.
    // By where it is, not by its folder's name: another project may have one of that name (Qixi Q0084).
    const id = (cellDir && isKb(this.workspace) ? cellIdAt(this.workspace, cellDir) : undefined) ?? this.idNow(`my/${folder}`);
    if (!open) return { designId: id };
    const opened = await this.handlers["cell.open"]({ id }, client);
    this.madeByAgent(client, id, clean, opened.shown);
    return opened;
  }

  /**
   * An agent made a cell for its person (batch 55 item 7): it goes in their Workspace list, as one they add themselves
   * does, and when none of their windows shows it, those are told. No window moves. The cell is on disk by now, so nothing
   * here may make it look as if it weren't: a retry would find its name taken.
   */
  private madeByAgent(client: Client & { actor: Actor }, cell: string, title: string, shown: ShownTo | undefined, threeD = false): void {
    const person = client.actor.kind === "agent" ? client.actor.onBehalfOf : undefined;
    if (!person) return;
    try {
      const mine = this.prefs.cells(person).workspace?.cells ?? [];
      if (!mine.includes(cell)) this.setPrefs(person, { workspace: { cells: [...mine, cell] } });
    } catch (e) {
      console.warn(`Qixi: ${cell} is made, but couldn't be added to the person's Workspace list: ${(e as Error).message}`);
    }
    if (shown?.window === false) for (const c of this.windowsOf(person)) this.send(c, { event: "agentMade", data: { cell, title, by: client.actor, ...(threeD ? { threeD } : {}) } });
  }

  /**
   * A chat's agent made a part: it opens in 3D in the window it was asked in, as `create_cell` opens a schematic there, and
   * is in the Workspace (Q0210). Not for a program outside the page, which may be busy while the person does something
   * else (Q0121). Answers what to add to the tool's words.
   */
  private showMade(client: Client & { actor: Actor }, id: string): string {
    // The page that shows the chat now; none while nobody is there (Q0250).
    const up = (c: Client | undefined) => (c?.follow ? this.clients.get(this.nowIn(c.follow)) : undefined), cell = this.cellsNow().find((c) => c.id === id);
    let page = up(client);
    for (let k = 0; k < 4 && page?.follow; k++) page = up(page); // an agent started by an agent
    if (!cell) return "";
    // A program in its own window: nothing opens, but it is in their Workspace and one line says so, as for a cell with a schematic.
    if (!client.follow) {
      if (client.actor.kind !== "agent" || !client.actor.onBehalfOf) return "";
      this.madeByAgent(client, cell.id, cell.title, { window: false, windows: 0, line: false }, true);
      if (client.room) return "";
      return `\n${cell.title} is in the person's Workspace list. To show it now: open_tab with tab "3d" and cell "${cell.id}".`;
    }
    if (!page || page.actor?.kind !== "human" || (page.app && page.app !== "zhinu")) return `\nNot opened for the person: ${cell.title} is in the knowledge base, no page of theirs could show it by itself.`;
    this.madeByAgent(client, cell.id, cell.title, undefined);
    this.send(page, { event: "tab", data: { tab: "3d", cell: cell.id, title: cell.title, by: client.actor } });
    return `\nOpened in the person's 3D window: ${cell.title}.`;
  }

  /** The person's own pages, without the connections of single windows inside them (D0456). */
  private windowsOf = (person: string): Client[] => [...this.clients.values()].filter((c) => !c.scoped && this.windowOf(c, person));

  /** Whether the person an agent works for sees this cell now. */
  private shownTo(client: Client & { actor: Actor }, id: string): { shown?: ShownTo } {
    const person = client.actor.kind === "agent" ? client.actor.onBehalfOf : undefined;
    if (!person) return {};
    // An agent on one's own computer may follow a window under another name (`leaderOf`).
    const leads = this.leaderOf(client);
    const pages = this.windowsOf(person), shows = (c: Client) => c.designId === id || this.appAddon(c)?.chatHome?.(c.id)?.id === id;
    // Niulang's own page has no line about what an agent made (AgentMade.tsx is in Qixi's).
    return { shown: { window: leads?.designId === id || [...this.clients.values()].some((c) => this.windowOf(c, person) && shows(c)), windows: pages.length, line: pages.some((c) => !c.app || c.app === "zhinu") } };
  }

  private setPrefs(who: string, prefs: Prefs): Prefs {
    const next = this.prefs.set(who, prefs);
    for (const c of this.clients.values()) if (c.actor?.kind === "human" && c.actor.id === who) this.send(c, { event: "prefs", data: next });
    return next;
  }

  /** The design's workspace folder, made on first need (KiCad copies get a source.json; D0040). */
  /** Symbols kept from datasheets in the open design's folder (D0135). */
  private projectLib() {
    return projectLibrary(this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined);
  }

  /** The open cell's table for the release check (Qixi Q0007), with the knowledge base's cell ids; none: undefined. */
  private workspaceCellTable(): { table?: CellRowsTable; cellIds?: Set<string>; error?: string } | undefined {
    const d = this.design, ws = this.workspace;
    const dir = ws && d ? designDir(ws, d.id) : undefined;
    const cell = ws && dir ? cellOfDesignDir(relative(ws, dir).replace(/\\/g, "/")) : undefined;
    if (!ws || !cell) return undefined;
    try {
      const table = readTable(ws, cell);
      return table ? { table, cellIds: new Set(cellIndex(ws).map((c) => c.id)) } : undefined;
    } catch (e) {
      return { error: (e as Error).message }; // a table that doesn't parse: a release-check blocker
    }
  }

  private folderFor(d: DesignSource): string {
    const ws = this.workspace!, od = this.opened.get(d.id);
    // An open cell is saved in its own folder or not at all, never in one that has its name (Qixi Q0084).
    if (od?.cellDir) {
      const no = this.look(od); // changed by another program, and nothing here is unsaved: it is still this cell's folder
      if ((no && (no !== "edited" || unsavedOf(od.engine))) || !existsSync(join(ws, od.cellDir))) throw new Error(whyApart(od));
      return cellViewDir(join(ws, od.cellDir));
    }
    // A KiCad file open here and not a cell yet gets a cell of its own: one made from the same file meanwhile isn't this one.
    const there = od && isKb(ws) && !(d.own || d.copyOnly) ? undefined : designDir(ws, d.id);
    if (there) return there;
    if (d.own || d.copyOnly) return d.dir;
    // Whose project it is (Q0074): whoever asks; for a save, whoever changed the cell last.
    const asks = this.context.getStore(), actor = asks && "actor" in asks ? asks.actor : (this.opened.get(d.id)?.engine.log.findLast((t) => t.kind !== "import")?.actor as Actor | undefined);
    const name = d.root.replace(/\.kicad_sch$/, "").split("/").pop()!, named = isKb(ws) ? this.cellNamed(name) : {}, other = named.there ?? named.also;
    const made = makeSourceFolder(ws, d.source ?? d.id, name, join(d.dir, d.root), actor && madeBy(actor));
    if (od && isKb(ws)) {
      // What was changed here isn't in that cell, and is never put into it: two cells, and that is said (Qixi Q0101).
      const who = other && asks && "actor" in asks ? this.asker(asks as Client & { actor: Actor }) : undefined, by = who && cellBy(ws, other!.dir, who);
      if (other) od.besides = `There was already a cell "${other.title}" (${other.cell}${by ? `, made by ${by}` : ""}) in the knowledge base. This KiCad file with your changes is a cell of its own, ${cellNameOf(itemDir(made))}: they are two cells now`;
      od.cellDir = relKey(ws, itemDir(made));
      od.onDisk = drawingOnDisk(itemDir(made));
    }
    this.keepIds(); // the KiCad file is a cell now, with an id of its own
    return made;
  }


  /** What the DRC host needs about the open design (D0266). */
  private drcEnv(): DrcEnv {
    const d = this.design;
    if (!d) throw new Error("No cell is open");
    const e = this.engine;
    return {
      get designId() { return d.id; }, // the first waiver makes the cell's folder, and with it its id (Qixi Q0084)
      ...(this.workspace && designDir(this.workspace, d.id) ? { folder: designDir(this.workspace, d.id)! } : {}),
      ...(this.workspace ? { ensureFolder: () => this.folderFor(d) } : {}),
      ...((where) => (where ? { where } : {}))(this.boardWhere()),
      board: async () => (await this.designBoard())?.board,
      ...(e ? { project: e.state, netlist: this.netlist() } : {}),
      footprint: (id) => this.footprintTextOf(id),
      cellsOld: () => this.layoutEd.cellsOld(),
    };
  }

  private boardWhere(ws?: WorkspaceDesign[], index?: CellEntry[]) {
    const d = this.design;
    if (!d) return undefined;
    // One scan for both lookups (batch 41 z1); a cell of the person's own needs none.
    ws ??= d.own ? undefined : scanWorkspace(this.workspace, index);
    const folder = this.workspace ? designDir(this.workspace, d.id, ws, index) : undefined;
    return boardFiles(folder, !d.own && !d.copyOnly && this.linked(d, ws) ? { dir: d.dir, root: d.root } : undefined);
  }

  /**
   * Pads for the fault library's neighbouring pins (D0198): a part's pads on the design's board
   * (placed and rotated), else its footprint's from KiCad's library (footprint frame), cached per footprint.
   */
  private async faultPads(): Promise<PadLookup> {
    const b = await this.designBoard(false);
    // The same lookup while the board is the same, so the fault library's staleness stays cached (batch-6 C).
    if (this.faultPadsMemo && this.faultPadsMemo.board === b && this.faultPadsMemo.design === this.design?.id) return this.faultPadsMemo.lookup;
    const lookup = this.padLookup(b);
    this.faultPadsMemo = { board: b, design: this.design?.id, lookup };
    return lookup;
  }
  private faultPadsMemo?: { board: DesignBoard | null; design: string | undefined; lookup: PadLookup };
  private padLookup(b: DesignBoard | null): PadLookup {
    const onBoard = new Map((b?.board.footprints ?? []).map((f) => [f.refdes, f]));
    const lib = new Map<string, PadGeom[] | undefined>();
    return ({ ref, footprint }) => {
      const f = onBoard.get(ref);
      if (f?.pads.length) {
        return f.pads.filter((p) => p.number && p.kind !== "npth" && p.layers.some((l) => /Cu$/.test(l))).map((p) => ({ number: p.number, x: p.at.x, y: p.at.y, w: p.size.w, h: p.size.h, angle: p.rotation, round: p.shape === "circle" }));
      }
      if (!footprint.includes(":")) return undefined;
      if (!lib.has(footprint)) {
        let fp: ReturnType<FootprintLibraries["get"]>;
        try {
          fp = this.footprintOf(footprint);
        } catch {
          fp = undefined; // an unreadable footprint file: pin numbers instead
        }
        lib.set(footprint, fp?.pads.filter((p) => p.copper && p.number && p.type !== "np_thru_hole").map((p) => ({ number: p.number, x: p.x, y: p.y, w: p.w, h: p.h, angle: p.angle, round: p.shape === "circle" })));
      }
      return lib.get(footprint);
    };
  }

  /** Where imported boards are kept, by file hash (D0205). */
  private get boardCacheDir(): string {
    return join(this.configDir ?? process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"), "cache", "boards");
  }

  /**
   * The open design's board (D0071) as JSON text: imported once per open design, in a worker thread and from the
   * file-hash cache when these files were imported before (D0205), so the session keeps answering meanwhile.
   */
  private designBoardText(): Promise<string | null> {
    const d = this.design, od = this.od;
    if (!d || !od) return Promise.resolve(null);
    // The design's own board (D0260) wins over its board files.
    const own = this.layoutEd.boardText();
    if (own) return Promise.resolve(own);
    if (od.boardCache?.designId === d.id) return Promise.resolve(od.boardCache.text);
    if (od.boardLoading) return od.boardLoading;
    const where = this.boardWhere();
    // The cached text has no designId (a copy of the same files hits the same entry): it goes in front.
    const p: Promise<string | null> = (where ? boardJsonOffThread(where, this.boardCacheDir).then((text) => `${designIdHead(d.id)}${text.slice(1)}`) : Promise.resolve(null)).then(
      (text) => {
        // Kept only if nothing changed the board meanwhile (attached, linked or unlinked).
        if (od.boardLoading === p) {
          od.boardCache = { designId: d.id, text, ...(where ? { from: where.from } : {}) };
          od.boardLoading = undefined;
        }
        return text;
      },
      (e) => {
        if (od.boardLoading === p) od.boardLoading = undefined;
        throw e;
      },
    );
    od.boardLoading = p;
    return p;
  }

  /**
   * The open design's board's zone fills as JSON text (a Zone[]): "[]" when it has none, else imported only when
   * first asked for (batch-6 B), in a worker and from the file-hash cache like the rest (D0205).
   */
  private async designFillsText(): Promise<string | null> {
    const od = this.od;
    const lite = await this.designBoardText();
    if (!lite || !od) return null;
    if (!lite.includes('"fillsLater":true,')) return "[]";
    const c = od.boardCache;
    if (c?.text === lite && c.fills !== undefined) return c.fills;
    if (od.fillsLoading) return od.fillsLoading;
    const where = this.boardWhere();
    if (!where) return "[]";
    const p: Promise<string> = boardJsonOffThread(where, this.boardCacheDir, "fills").then(
      (text) => {
        if (od.fillsLoading === p) {
          if (od.boardCache?.text === lite) od.boardCache.fills = text;
          od.fillsLoading = undefined;
        }
        return text;
      },
      (e) => {
        if (od.fillsLoading === p) od.fillsLoading = undefined;
        throw e;
      },
    );
    od.fillsLoading = p;
    return p;
  }

  /** The whole board as JSON text, its fills put in (for callers that didn't ask for it without them). */
  private async fullBoardText(): Promise<string | null> {
    const lite = await this.designBoardText();
    if (!lite) return lite;
    const fills = await this.designFillsText();
    return fills === null ? lite : withFills(lite, fills);
  }

  /** The open design's board as objects, for the session's own use (parsed once, when first needed); `fills: false` without its zone fills. */
  private async designBoard(fills = true): Promise<DesignBoard | null> {
    const od = this.od, lite = await this.designBoardText();
    const text = fills ? await this.fullBoardText() : lite;
    const c = od?.boardCache;
    const parse = () => (text ? (JSON.parse(text) as DesignBoard) : null);
    if (!c || c.text !== lite) return parse();
    return fills ? (c.value ??= parse()) : (c.lite ??= parse());
  }

  /**
   * Make sure the design's board is in the file-hash cache, in the background (on design.open, D0205), without
   * keeping it in the session's memory: the first Board view then only reads the cache.
   */
  private warmBoard(): void {
    const where = this.boardWhere();
    if (where) boardJsonOffThread(where, this.boardCacheDir).catch(() => {});
  }

  /** A file inside one of the open design's folders (refuses anything outside). */
  private folderPath(root0: "design" | "source" | "kb" | "workspace", rel = ""): string {
    const d = this.design;
    const root = kbRootOf(root0); // "workspace": the knowledge base's name before D0467
    const base = root === "kb" ? this.workspace : root === "design" ? (d && this.workspace ? designDir(this.workspace, d.id) : undefined) : d && !d.own ? d.dir : undefined;
    if (!base) throw new Error(root === "design" ? "This design has no folder yet: Zhinü saves a copy in the knowledge base when you change something" : root === "kb" ? "No knowledge base folder" : `No ${root} folder`);
    // A design's knowledge/ (and sim/) files live beside hardware/ in the new layout (D0108): read them where they're written.
    const full = normalize(root === "design" ? placeOf(base, rel) : join(base, rel));
    const within = normalize(root === "design" ? itemDir(base) : base);
    if (!isInside(full, within, { orSame: true })) throw new Error(`Not allowed: ${rel}`);
    return full;
  }

  /** How an agent's edits land: as a proposal (default) or directly, per its person's preference (D0041). */
  /** Parts already on this computer for an offline part search (D0101): the open design's, then library symbols. */
  private localParts(query: string, target?: PartTarget): PartResult[] {
    const at = host.now();
    const mine = this.engine ? designParts(this.engine.state, at).filter((r) => matchesQuery(r, query)) : [];
    const toResult = (h: LibraryHit): PartResult => {
      const kind = kindOf({ libId: h.libId, ...(h.reference ? { reference: h.reference } : {}) });
      return {
        key: `lib:${h.libId}`, mpn: h.libId.split(":").pop()!, manufacturer: "", ...(h.description ? { description: h.description } : {}),
        lifecycle: "unknown", parameters: h.keywords ? [{ name: "Keywords", value: h.keywords }] : [], offers: [], sources: ["library"], fetchedAt: at, libId: h.libId,
        ...(kind ? { kind } : {}), ...(h.pins ? { pins: h.pins } : {}),
      };
    };
    // For a part (D0209): look further, keep the ten that fit plus a few that don't (they come back as hidden, with why).
    const hits = this.libraries.search(query, target ? 200 : 10).map(toResult);
    const fit = target && filterForPart(hits, target);
    const lib = fit ? [...fit.results.slice(0, 10), ...fit.hidden.slice(0, 5).map((h) => h.result)] : hits;
    return [...mine, ...lib];
  }

  /** An agent's mode (D0380): its person's "Agent changes" setting, else the default (Auto). */
  private agentEdits(a: Actor): "propose" | "direct" {
    if (a.kind !== "agent") return "direct";
    return a.onBehalfOf ? agentEditsOf(this.prefs.get(a.onBehalfOf)) : agentEditsDefault();
  }

  /**
   * The cell a symbol-view call means (D0507): `id`, else the open cell; its folder (the schematic view's, whose
   * sibling `symbol/` holds the symbol), its name and its schematic (open: the engine's; else its saved copy).
   */
  /** A cell's name when no other cell has it (a Design field naming it then means this cell), else undefined (review H fix 4). */
  private uniqueLabel(c: { id: string; label: string; all: DesignSource[] }): string | undefined {
    return c.all.some((d) => d.id !== c.id && d.label === c.label) ? undefined : c.label;
  }

  /** `all`, `index`: the cells as this call read them, once. */
  private async symbolCell(id?: string): Promise<{ id: string; label: string; dir: string; project?: Project; all: DesignSource[]; index: CellEntry[] }> {
    const cid = id ?? this.design?.id;
    if (!cid) throw new Error("No cell is open: say which cell");
    if (!this.workspace) throw new Error("A cell's symbol lives in the knowledge base; this server has none");
    // Only a cell that exists (open here, or listed): an unknown id would make a junk folder on save, and a "my/../…"
    // id one outside the knowledge base (batch 32 review fix 1). The folder must also stay inside the knowledge base.
    const index = this.cellsNow(), ws = scanWorkspace(this.workspace, index), all = this.allDesigns(ws, index);
    if (!this.opened.has(cid) && !all.some((d) => d.id === cid)) throw new Error(`No cell ${cid} in the knowledge base`);
    const dir = designDir(this.workspace, cid, ws, index);
    if (!dir) throw new Error(`No cell ${cid} in the knowledge base (a KiCad cell gets a folder when it is saved)`);
    if (!isInsideDir(this.workspace, dir)) throw new Error(`Cell ${cid}'s folder is outside the knowledge base`);
    const mine = ws.find((w) => w.id === cid);
    let project = this.opened.get(cid)?.engine.state;
    if (!project) {
      try {
        const saved = readProjectDir(dir);
        project = saved ? loadProject(saved).project : undefined;
      } catch {
        project = undefined; // no schematic to compare with: the window still opens the symbol
      }
    }
    return { id: cid, label: mine?.name ?? project?.name ?? cid.split("/").pop() ?? cid, dir, ...(project ? { project } : {}), all, index };
  }

  /** `ws`, `index`: a scan and the cells the caller already has (batch 41 z1: one scan per call, not three). */
  private allDesigns(ws?: WorkspaceDesign[], index = this.cellsNow()): DesignSource[] {
    ws ??= scanWorkspace(this.workspace, index);
    // A KiCad file kept as a cell is listed as that cell, by its id (Qixi Q0084); `source` is still its address.
    const sources = listDesigns(this.roots).map((d) => {
      const id = this.idNow(d.id, index);
      return id === d.id ? d : { ...d, id, source: d.id };
    });
    // Zhinü's copies stay listed when their KiCad original is gone (D0058), and a second copy of one file as its own cell.
    const known = new Set(sources.map((d) => d.id));
    const orphans = ws
      .filter((w) => !w.own && !known.has(w.id))
      .map((w) => ({ id: w.id, label: `${w.name} (Zhinü copy)`, dir: w.dir, root: w.rootFile, copyOnly: true, ...(w.source ? { source: w.source } : {}) }));
    return [...ownDesignsOf(ws), ...sources, ...orphans];
  }

  /**
   * Every name a problem report must not carry (batch 43 a4): cells, projects, libraries and their folders, the open
   * cell's nets and sheets as written, and the people here. Each source that can't be read is left out.
   */
  private knownNames(asks: Client): KnownNames {
    const designs = new Set<string>(), exact = new Set<string>(), people = new Set<string>();
    const from = (fn: () => void) => {
      try {
        fn();
      } catch {
        /* the rest still counts */
      }
    };
    const ws = this.workspace;
    from(() => { for (const d of this.allDesigns()) for (const n of [d.label, basename(d.id)]) designs.add(n); });
    if (ws) {
      designs.add(basename(ws));
      from(() => { for (const c of cellIndex(ws)) for (const n of [c.id, c.title, c.folder, c.home, ...(c.formerPaths ?? []).map((f) => basename(f)), ...(c.source ? [basename(c.source)] : [])]) designs.add(n); });
      from(() => { for (const p of listProjects(ws)) for (const n of [p.folder, p.title]) designs.add(n); });
      from(() => { for (const l of this.partLibraries.info([])) if (!l.builtin) for (const n of [l.name, l.title]) designs.add(n); });
    }
    if (this.engine) {
      from(() => { for (const n of this.netlist().nets) { exact.add(n.name); exact.add(basename(n.name)); } });
      from(() => { for (const s of Object.values(this.requireEngine().state.sheets)) { exact.add(basename(s.file)); for (const c of s.sheets) exact.add(c.name); } });
    }
    const owner = this.standing(asks)?.level === "owner";
    if (owner) {
      from(() => people.add(gitUserNameNow()));
      from(() => { for (const p of this.gate?.store.list().people ?? []) people.add(p.name); }); // everyone invited (Q0058)
    }
    // Anyone else: themselves and who is on their cell, whom they see anyway (a name taken out would confirm a guess).
    for (const c of this.clients.values()) if ((owner || c.id === asks.id || (asks.here !== undefined && c.here === asks.here)) && c.actor) people.add(c.actor.kind === "human" ? c.actor.id : (c.actor.onBehalfOf ?? ""));
    people.delete("Guest"); // what a page without a name says
    return { designs, exact, people };
  }

  /** Whether this KiCad copy may read its original (re-import); designs made in Zhinü have none (D0058). */
  private linked(d: DesignSource, ws?: WorkspaceDesign[]): boolean {
    if (d.own || d.copyOnly) return false;
    const w = this.workspace ? (ws ?? scanWorkspace(this.workspace)).find((x) => x.id === d.id) : undefined;
    return w ? w.linked : true;
  }

  /**
   * Run commands as an actor. An agent's circuit edits are kept at once (D0380, Auto, the default) or,
   * when its person chose Manual, become a proposal they keep or drop (D0041); that includes Use this part
   * (D0101), binding (D0214), a drawn block's parts (D0128 §6) and a schematic from a sketch or image.
   */
  private dispatchFrom(actor: Actor, commands: Parameters<Engine["dispatch"]>[1], why?: string, title?: string): { created: string[]; seq: number; notes?: string[] } {
    const e = this.requireEngine();
    const before = e.state;
    // A library part's order number goes with its value and package, in the same step (D0557).
    const order = orderCommands(this.partLibraries, before, Array.isArray(commands) ? commands : [commands]);
    if (order.commands.length) commands = [...(Array.isArray(commands) ? commands : [commands]), ...order.commands];
    if (order.notes.length) why = [why, ...order.notes].filter(Boolean).join(" · ");
    // D0491: agents answering in the same chat share their overlays (each Claude Code turn is its own process).
    const chat = this.agentChatOf(actor);
    const sameChat = chat ? (o: Actor) => o.kind === "agent" && this.agentChats.get(o.id) === chat : undefined;
    const r = e.dispatch(actor, commands, { ...(why ? { why } : {}), ...(sameChat ? { sameChat } : {}) });
    const list = Array.isArray(commands) ? commands : [commands];
    // Auto (D0380, the default) keeps every one of these when made, still the agent's and unverified;
    // only in Manual mode are they proposals. Before D0380 they were proposals whatever the setting.
    if (actor.kind === "agent" && this.agentEdits(actor) === "propose" && !list.some((c) => c.type.startsWith("proposal."))) {
      const change = diffObjects(before, e.state);
      if (change.objects.length || change.junctions.length) {
        const open = Object.values(e.state.proposals).find((p) => p.agent === actor.id && p.changes.some((c) => c.decision.status === "pending"));
        const summary = summarizeChange(change.objects);
        e.dispatch(actor, {
          type: "proposal.record",
          args: { ...(open ? { proposal: open.uuid } : {}), title: open?.title ?? title ?? why ?? summary[0] ?? "changes", change: { seq: r.txn.seq, summary, ...(why ? { why } : {}), ...change } },
        });
      }
    }
    this.tellOrder(actor, order.notes);
    return { created: r.created, seq: r.txn.seq, ...(order.notes.length ? { notes: order.notes } : {}) };
  }

  /** What happened to order numbers (D0557), in the windows of the person whose change it was. */
  private tellOrder(actor: Actor, notes: readonly string[]): void {
    const person = personBehind(actor);
    if (!notes.length || !this.design || person === undefined) return;
    for (const c of this.windowsHere(this.design.id)) if (samePerson(c.actor.id, person)) this.send(c, { event: "orderFollowed", data: { text: notes.join(" ") } });
  }

  /** D0491: the window each agent connection follows, by actor id (set at hello). */
  private agentWindows = new Map<string, string>();
  /**
   * D0491: the chat each agent last worked in, by actor id: the chat its window has now (`chatCurrent`), else the window
   * itself. Kept for the server's life, since a Claude Code turn's process (and its connection) ends with the turn while
   * its overlays stay up; one short string per turn.
   */
  private agentChats = new Map<string, string>();
  private agentChatOf(actor: Actor): string | undefined {
    if (actor.kind !== "agent") return undefined;
    const w = this.agentWindows.get(actor.id);
    if (!w) return this.agentChats.get(actor.id);
    const cur = this.chatCurrent.get(this.nowIn(w));
    const key = cur ? `chat:${cur.dir ?? ""}#${cur.id}` : `window:${w}`;
    this.agentChats.set(actor.id, key);
    return key;
  }

  private undoRedo(kind: "undo" | "redo", actor: Actor, anyway: boolean, runs: { opening: string; first: number; last: number }[] = []): UndoReply | null {
    const e = this.requireEngine();
    try {
      const did = e.replayRun(actor, kind, runs.filter((r) => r.opening === openingOf(e)), { anyway }), last = did.at(-1), undone = did.flatMap((r) => r.undone);
      if (!last) return null;
      return { seq: last.txn.seq, ...(did.length > 1 ? { run: { first: did[0]!.txn.seq, last: last.txn.seq } } : {}), note: undoNote(kind, undone, actor), undone: undone.map((u) => ({ seq: u.seq, who: shortActor(u.actor, actor), changes: u.changes })) };
    } catch (x) {
      if (!(x instanceof UndoRefused)) throw x;
      return { refused: x.message, blocking: x.blocking.map((u) => ({ seq: u.seq, who: shortActor(u.actor, actor), changes: u.changes })) };
    }
  }

  /** The paper a ported page lands on (D0509): the open cell's page, else A4 landscape. */
  private portPaper(sheet?: string): { x: number; y: number } {
    const st = this.engine?.state;
    if (!st) return { x: 297, y: 210 };
    const inst = sheet ? sheetInstances(st).find((i) => i.path === sheet || i.file === sheet) : undefined;
    return st.sheets[inst?.file ?? st.rootFile]?.paper ?? { x: 297, y: 210 };
  }

  /** An original for porting (D0509): a path the person named, or an image sent in the chat. */
  private async openPortOriginal(path: string | undefined, image: string | undefined, straighten: boolean | undefined, client: Client & { actor: Actor }): Promise<Original> {
    if (!path === !image) throw new Error("Give path (a PDF, PNG or JPEG on this computer, as the person named it) or image (the id of one sent in the chat), not both");
    if (image) {
      // Only what this person (or the agent acting for them) sent (batch 32 review, Y finding 5).
      let person: string | undefined;
      try {
        person = personOf(client.actor);
      } catch {
        person = undefined;
      }
      const pdf = sentTo(this.chat.sentFile(image), person);
      if (pdf) return openOriginal(new Uint8Array(Buffer.from(pdf.data, "base64")), pdf.name, { ...(straighten === false ? { straighten } : {}) });
      const sent = sentTo(this.chat.image(image), person);
      if (!sent) throw new Error(`No recent image ${image} (images sent in the chat are kept until the server restarts)`);
      return openOriginal(new Uint8Array(Buffer.from(sent.image.data, "base64")), sent.title ?? image, { ...(straighten === false ? { straighten } : {}) });
    }
    const f = readOriginalFile(path!);
    return openOriginal(f.bytes, f.name, { ...(straighten === false ? { straighten } : {}) });
  }

  /** Why whoever calls has no cell, when there is more to say than that none is open. */
  private nowhereNow(): string | undefined {
    const c = this.context.getStore();
    return c && "actor" in c ? c.nowhere : undefined;
  }

  private requireEngine(): Engine {
    if (!this.engine) throw new Error(this.nowhereNow() ?? "No cell is open. Open a cell first.");
    return this.engine;
  }

  private netlist(): NetlistResult {
    const e = this.requireEngine();
    const seq = e.log.length;
    if (this.netCache?.seq !== seq) this.netCache = { seq, result: computeNetlist(e.state, this.od ? (this.od.netPages ??= new NetlistCache()) : undefined) };
    return this.netCache.result;
  }

  /**
   * Who a connection is (Q0058). Without sign-in (this computer, in process): who it says, as before (D0016). A
   * signed-in device: its person, and an agent on it works for them. A program with the token in `server.json` (the
   * MCP bridge): an agent, for this computer's person, or for the person whose window it follows when that is an
   * owner's (the built-in chat's Claude Code); never a person itself, since an AI app could then speak as them.
   */
  private identify(client: Client, standing: Standing | undefined, said: Actor, follow: string | undefined): Actor {
    if (!this.signedIn(client)) return said;
    const window = follow ? this.at(follow) : undefined;
    const theirs = window?.actor && (window.actor.kind === "human" ? window.actor.id : window.actor.onBehalfOf);
    let person = standing?.person;
    // A person's key for their program too (Q0081): as a person it could loosen or answer their Claude Code.
    if (client.access!.via !== "device" && said.kind !== "agent") throw new Error("Programs sign in as an agent (hello: actor.kind \"agent\"), not as a person");
    if (client.access!.via === "program") {
      person = window && this.standing(window)?.level === "owner" && theirs ? theirs : (this.defaultHuman() ?? "Guest");
    }
    if (!person) throw new Error("You're signed out of this Qixi. Ask the server admin for a new link");
    // Somebody comes in: whoever was removed in the terminal since the last look, perhaps of the same name, goes now.
    if (client.access!.via === "device") this.endSignedOut();
    if (window && (!theirs || !samePerson(theirs, person))) throw new Error("That window is someone else's: only their own agents work in it");
    if (said.kind === "human") return { ...said, id: person };
    // An agent's id carries its undo, its overlays and its chat: not another person's agent's.
    const taken = [...this.clients.values()].some((c) => c !== client && c.actor?.kind === "agent" && c.actor.id === said.id && !samePerson(c.actor.onBehalfOf ?? "", person));
    if (taken) throw new Error(`An agent of someone else is called ${said.id}: connect with another id`);
    return { ...said, onBehalfOf: person };
  }

  /** Every file the session lists (files.list), before what the caller may see. */
  private listAllFiles(): Methods["files.list"]["result"] {
    const d = this.design;
    // No design open (Niulang's app, D0226): the knowledge base is the listing.
    if (!d) return this.workspace && isKb(this.workspace) ? { workspace: this.workspace, kb: { dir: this.workspace, files: this.plotSources.mark(this.workspace, this.tagAddons(this.workspace, listFiles(this.workspace, 3000, true).filter((f) => !/^_kb\/(local\/)?(index|metrics|trash)\//.test(f.path) /* the machine folders: _kb/local/ from v6 (Qixi Q0005) */))) } } : {};
    const dir = this.workspace ? designDir(this.workspace, d.id) : undefined;
    // The open cell's folder, so the Plot window can list its files first (D0497).
    const cell = this.workspace && dir && isKb(this.workspace) ? cellOfDesignDir(relative(this.workspace, dir).split(sep).join("/")) : undefined;
    return {
      ...(this.workspace ? { workspace: this.workspace } : {}),
      ...(this.workspace ? { design: dir ? { dir, exists: true, files: this.plotSources.mark(dir, this.tagAddons(dir, listFiles(dir, 3000, true))), ...(cell ? { cell } : {}) } : { dir: join(this.workspace, d.own ? cellNameOf(itemDir(d.dir)) : d.root.replace(/\.kicad_sch$/, "").split("/").pop()!), exists: false, files: [] } } : {}),
      ...(d.copyOnly ? { source: { dir: "", files: [], linked: false, missing: true } } : !d.own ? { source: { dir: d.dir, files: this.linked(d) && existsSync(d.dir) ? listFiles(d.dir) : [], linked: this.linked(d), ...(existsSync(join(d.dir, d.root)) ? {} : { missing: true }) } } : {}),
      ...(this.workspace && isKb(this.workspace) ? { kb: { dir: this.workspace, files: this.plotSources.mark(this.workspace, this.tagAddons(this.workspace, listFiles(this.workspace, 3000, true).filter((f) => !/^_kb\/(local\/)?(index|metrics|trash)\//.test(f.path)))) } } : {}),
      ...(this.workspace && isKb(this.workspace) && dir ? (() => {
        const product = productOf(this.workspace!, dir);
        return product ? { product } : {};
      })() : {}),
    };
  }

  private defaultHuman(): string | undefined {
    // Kept, not git started on every hello (batch 41 z1, git-user.ts).
    return gitUserNameNow() || undefined;
  }

  private handlers: { [M in CoreMethod]: Handler<M> } = {
    hello: async (said0, client) => {
      // The chat's own agent says which chat it works for (chat.ts): it follows the window that was asked in.
      const p = typeof said0.follow === "string" && said0.follow.startsWith(CHAT_OF) ? { ...said0, follow: this.chat.placeOf(said0.follow) } : said0;
      if (p !== said0 && !p.follow) throw new Error("The chat this agent worked for is over");
      if (p !== said0) client.ofChat = said0.follow!;
      if (!PROTOCOLS_ACCEPTED.includes(p.protocol)) throw new Error(`Protocol ${p.protocol} not supported (server speaks ${PROTOCOL})`);
      // Every change must name its actor; agents must say which model and provider they are (D0016).
      const actor = Actor.safeParse(p.actor);
      if (!actor.success) throw new Error("hello: actor must be a human { kind: 'human', id } or an agent { kind: 'agent', id, model, provider }");
      // The role comes from the local config (D0069); a client may ask for a lower one, never a higher one.
      // Signed in (Q0058): the server says whose connection this is, whatever the actor said.
      const standing = this.standing({ ...(client.access ? { access: client.access } : {}), info: client.info, actor: actor.data });
      const who = this.identify(client, standing, actor.data, typeof p.follow === "string" ? p.follow : undefined);
      const configured = this.roles.roleFor(who.kind === "human" ? who.id : who.onBehalfOf);
      const asked = who.role ? lowerRole(who.role, configured) : configured;
      const role = standing?.level === "viewer" ? lowerRole("technician", asked) : asked;
      client.actor = { ...who, role };
      if (client.actor.kind === "agent" && !client.room) delete client.actor.askedBy; // for a room's own answer to say
      // Said again on an open connection, before the server noticed a level changed from outside (`zhinu people`).
      if (client.owned && standing?.level !== "owner") this.lowered(client);
      client.owned = standing?.level === "owner";
      client.lean = LEAN_PROTOCOLS.includes(p.protocol);
      client.oldKbWords = !KB_WORD_PROTOCOLS.includes(p.protocol);
      client.oldInfoSections = !BASIC_CARD_PROTOCOLS.includes(p.protocol);
      const said: ClientInfo | undefined = p.client && typeof p.client === "object" ? p.client : undefined;
      client.device = deviceOf(client.actor, client.info, said);
      if (typeof said?.app === "string") client.app = said.app.slice(0, 60);
      // Whose computer this is: not for a device of someone else.
      const hum = client.access?.device ? undefined : this.defaultHuman();
      // Which design it is on (D0189): a window it follows, a design of its own, or (an agent) its person's latest window.
      if (typeof p.follow === "string" && p.follow) client.follow = p === said0 ? this.nowIn(p.follow) : p.follow;
      this.atWork(client);
      if (client.actor.kind === "agent" && client.follow) this.agentWindows.set(client.actor.id, client.follow);
      if (p.scoped === true) client.scoped = true;
      // `cell` (zhinu/v4, D0472); `design` is its old name, still accepted.
      const own = this.ofComputer(client.access) ? undefined : typeof p.cell === "string" && p.cell ? p.cell : typeof p.design === "string" && p.design ? p.design : undefined;
      if (own) {
        client.standalone = true;
        await this.handlers["cell.open"]({ id: own }, client as Client & { actor: Actor });
      }
      // A person's new connection (a window) is on no design until it opens one; it is offered the one its
      // person used last, else the one opened last in the session.
      const isWindow = client.actor.kind === "human" && !client.follow && !client.designId;
      await this.reopenOwn(client as Client & { actor: Actor });
      const leader = isWindow ? undefined : this.leaderOf(client);
      const designId = isWindow ? undefined : this.designIdOf(client);
      const recent = client.room ? undefined : (isWindow ? this.designIdOf(client) : undefined) ?? (this.personAmongOthers(client) ? undefined : this.lastOpened());
      return {
        connection: client.id, role, ...(designId ? { designId } : {}), ...(leader ? { follows: leader.id } : {}),
        ...(recent ? { recentDesignId: recent } : {}), ...(hum ? { defaultHuman: hum } : {}),
        access: accessMe(client as Client & { actor: Actor }, standing, this.gate),
      };
    },
    // The person's own designs first, then test designs and KiCad demos.
    // `folders` (batch 16 item 12, D0361): where each lives, for the dropdown's This project (Niulang items there).
    // `project` (D0364): the project each workspace design is in, by folder and title.
    "cells.list": (_p, client) => {
      const index = this.cellsNow(), ws = scanWorkspace(this.workspace, index), asker = this.asker(client);
      const by = asker && this.workspace ? examplesBy(this.workspace, asker, ws) : undefined;
      const projects = this.workspace ? listProjects(this.workspace) : [], titles = new Map(projects.map((p) => [p.folder, p.title]));
      // A KiCad copy whose schematic wasn't changed yet has a folder too (its breadboard, its programs): Niulang finds it by that.
      // Only the cells the scan has no schematic of are looked at, by the projects' own lists: no second walk (batch 49 item 2, review).
      const has = new Set(ws.map((w) => w.id)), drawn = new Set(ws.map((w) => itemDir(w.dir))), all = this.allDesigns(ws, index);
      const rest = all.some((d) => !has.has(d.id)) ? projects.flatMap((p) => p.dirs.map((d) => join(this.workspace!, d))).filter((d) => !drawn.has(d)) : [];
      const made = this.workspace && rest.length ? sourceFolders(this.workspace, undefined, rest) : undefined;
      return all.map(({ id, label, dir, source }) => {
        const copy = ws.find((w) => w.id === id)?.dir ?? (source ? made?.get(source) : undefined);
        const folders = [...new Set([dir, itemDir(dir), ...(copy ? [copy, itemDir(copy)] : [])].map((f) => normalize(f)))];
        const folder = this.workspace ? projectOfDir(this.workspace, copy ?? dir) : undefined;
        return { id, label, folders, ...(folder ? { project: { folder, title: titles.get(folder) ?? folder } } : {}), ...(by?.has(id) ? { by: by.get(id)! } : {}) };
      });
    },
    "projects.list": (_p, client) => {
      const asker = this.asker(client), index = this.workspace ? cellIndex(this.workspace) : [];
      return this.workspace ? listProjects(this.workspace).map(({ folder, title, main, items, dirs, dir, lone }) => {
        const by = asker && (lone ? cellBy(this.workspace!, dirs[0]!, asker) : projectBy(dir, asker));
        return { folder, title, ...(main ? { main } : {}), items, dirs, ...(lone ? { lone } : {}), cells: dirs.flatMap((d) => cellIdAt(this.workspace!, d, index) ?? []), ...(by ? { by } : {}), ...(asker && !isMine(by, asker) ? { others: true as const } : {}) };
      }) : [];
    },
    // Items (D0298): the simple list beside Files, the same rows for the page and for agents (as words).
    // Interconnect and Faults (batch 23 item 4, D0440) show with their add-ons on. Faults: only what is kept (faults.stale
    // reads the library and compares it with the design, cached per state); nothing here generates rows.
    // A cell's pages for the windows' title search (Zhinü D0456), read without opening it on this connection: the open
    // engine's state if some window has it open, else its saved copy, else its KiCad files. Nothing is kept open.
    "cell.pages": async ({ id }) => {
      if (typeof id !== "string" || !id) throw new Error("design.pages needs a cell id");
      const open = this.opened.get(id);
      let project = open?.engine.state;
      if (!project) {
        const index = this.cellsNow(), ws = scanWorkspace(this.workspace, index), d = this.allDesigns(ws, index).find((x) => x.id === id);
        if (!d) throw new Error(`No cell ${id}`);
        const saved = this.workspace ? readProjectDir(designDir(this.workspace, id, ws, index)) : undefined;
        project = saved ? loadProject(saved).project : d.own || d.copyOnly ? undefined : await importKicadSchematic(d.root, async (f) => readDesignFile(d, f));
        if (!project) throw new Error(`The saved copy of ${id} is missing`);
      }
      return { designId: id, pages: pageList(project, 300) }; // the first pages only: a deep design has too many (D0469)
    },
    // A closed cell's Workspace tree (batch 30 e4, D0500): the same rows as cell.items, read from the knowledge base
    // (its saved copy and its folder), without opening it on any connection, so expanding twenty cells in the Workspace
    // opens none (no engine, no window moves). An open cell answers from its engine. Saved copies are kept per file time.
    // A cell's symbol view (batch 32 g3, D0507): read, saved checked, removed into the trash.
    "cell.symbol": async ({ id }) => {
      const c = await this.symbolCell(id);
      const r = readCellSymbol(c.dir);
      // Parts of the open cell that are this cell (their Design field names it, as the BOM's cell rows read it).
      const open = this.design && this.design.id !== c.id ? this.requireEngine().state : undefined;
      // `current`: the part shows the symbol as saved; Update offers the others (batch 33 c6).
      const usedIn = open ? cellPartUses(open, this.touchNames(c.id, undefined, c.index), this.uniqueLabel(c), r.symbol) : [];
      return { id: c.id, label: c.label, ...(r.symbol ? { symbol: r.symbol } : {}), ...(r.error ? { error: r.error } : {}), pins: c.project ? cellSymbolPins(c.project) : [], ...(this.workspace ? { file: cellSymbolPath(this.workspace, c.dir) } : {}), usedIn };
    },
    "cell.saveSymbol": async ({ id, symbol, check, why }, client) => {
      const c = await this.symbolCell(id);
      // Who and why (D0016, review fix 4): kept in the file's provenance and a line of the symbol view's history.
      return saveCellSymbol(c.dir, symbol, c.label, !!check, { actor: client.actor, ...(why ? { why } : {}) });
    },
    // Update the open cell's parts that are this cell to its symbol view (batch 33 c6): one undo step; an agent's is a proposal.
    "cell.updateParts": async ({ id, parts, check, why }, client) => {
      const c = await this.symbolCell(id);
      if (this.design?.id === c.id) throw new Error("A cell can't contain itself: open the cell that uses it");
      const sym = readCellSymbol(c.dir);
      if (!sym.symbol) throw new Error(sym.error ?? `${c.label} has no symbol yet: make one first`);
      const { updated, commands } = cellPartUpdates(this.requireEngine().state, this.touchNames(c.id, undefined, c.index), this.uniqueLabel(c), sym.symbol, parts);
      if (check || !commands.length) return { updated, applied: false };
      const r = this.dispatchFrom(client.actor, commands as never, why ?? `update ${updated.map((u) => u.reference).join(", ")} to ${c.label}'s symbol`);
      return { updated, applied: true, seq: r.seq };
    },
    "cell.removeSymbol": async ({ id, why }, client) => {
      const c = await this.symbolCell(id);
      if (!this.workspace || !readCellSymbol(c.dir).symbol && !readCellSymbol(c.dir).error) return {};
      const e = moveToTrash(this.workspace, [cellSymbolPath(this.workspace, c.dir)], { who: whoOf(client.actor), at: new Date().toISOString(), why: why ?? `removed ${c.label}'s symbol`, board: c.id });
      return { trash: e.id };
    },
    // A cell's views by its folder (batch 34 w1, Qixi Q0029): names only, from inside the knowledge base only.
    "cell.views": async ({ dir }) => {
      if (!this.workspace) return { views: [] };
      const rel = typeof dir === "string" ? dir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "") : "";
      if (!rel || rel.split("/").some((x) => x === ".." || x === "." || !x) || !/^(libraries|projects)\//.test(rel)) throw new Error("cell.views needs a cell folder in the knowledge base (libraries/… or projects/…)");
      return { views: viewFoldersOf(join(this.workspace, rel)) };
    },
    "kb.cells": () => {
      if (!this.workspace || !isKb(this.workspace)) return { cells: [] };
      const index = cellIndex(this.workspace);
      return { cells: index.map((c) => kbCellInfo(c, index)) };
    },
    "cell.find": ({ ref }) => {
      if (typeof ref !== "string" || !ref) throw new Error("cell.find needs a cell's name (ref)");
      if (!this.workspace || !isKb(this.workspace)) return {};
      const index = cellIndex(this.workspace), c = cellOfOldLink(this.workspace, ref, index);
      return c ? { cell: kbCellInfo(c, index), ...(c.guess ? { guess: true as const } : {}) } : {};
    },
    "cell.outline": async ({ id }) => {
      if (typeof id !== "string" || !id) throw new Error("cell.outline needs a cell id");
      // One walk of the knowledge base and one look at its cells for this call (review fix 3, batch 52).
      const index = this.cellsNow(), ws = scanWorkspace(this.workspace, index);
      const d = this.allDesigns(ws, index).find((x) => x.id === id);
      if (!d) throw new Error(`No cell ${id}`);
      const mine = ws.find((w) => w.id === id);
      const folder = !this.workspace ? undefined : mine?.dir ?? designDir(this.workspace, id, ws, index);
      let project = this.opened.get(id)?.engine.state;
      if (!project) {
        // What the tree is read from (review fix 2): the saved copy's files, its spice view, and the KiCad files it was
        // imported from (a copy not saved yet, or a KiCad cell with no folder at all).
        const sig = [
          folder ? folderStamp(folder) : "-",
          folder ? folderStamp(join(folder, "..", "simulation")) : "-", // Qixi Q0016 (views/spice/ before)
          d.dir ? folderStamp(d.dir, (f) => f.endsWith(".kicad_sch") || f.endsWith(".kicad_pro")) : "-",
        ].join("|");
        const kept = this.outlines.get(id);
        if (kept?.sig === sig) project = kept.project;
        else {
          const saved = folder ? readProjectDir(folder) : undefined;
          project = saved ? loadProject(saved).project : d.own || d.copyOnly ? undefined : await importKicadSchematic(d.root, async (f) => readDesignFile(d, f));
          if (!project) throw new Error(`The saved copy of ${id} is missing`);
          // Most recently read last; few kept (whole projects: memory matters on a laptop, review fix 3).
          this.outlines.delete(id);
          this.outlines.set(id, { sig, project });
          while (this.outlines.size > 8) this.outlines.delete(this.outlines.keys().next().value!);
        }
      }
      const label = mine?.name ?? project.name;
      // Its board files, as cell.items finds them for the open cell (boardWhere): without them a closed IC's GDS read as
      // "Layout, from the schematic" in the Workspace (batch 35 z1).
      const where = boardFiles(folder, !d.own && !d.copyOnly && this.linked(d, ws) ? { dir: d.dir, root: d.root } : undefined);
      const host = designItemsHost({ id, label, ...(this.workspace ? { workspace: this.workspace } : {}), ...(folder ? { folder } : {}), ...(where ? { board: where } : {}), ...(lastDrc(id) ? { drc: lastDrc(id)! } : {}), ws });
      return designItems(project, { ...host, ...(this.addon["interconnect.get"] ? { interconnect: true } : {}) });
    },
    "cell.items": async ({ text, all }, client) => {
      const d = this.design;
      if (!d) throw new Error("No cell is open");
      this.flush();
      const index = this.cellsNow(), ws = scanWorkspace(this.workspace, index), where = this.boardWhere(ws, index);
      const folder = this.workspace && designDir(this.workspace, d.id, ws, index);
      const label = ws.find((w) => w.id === d.id)?.name ?? this.requireEngine().state.name;
      let faults: { rows: number; stale: number } | null | undefined;
      const fl = this.addon["faults.library"];
      if (fl) {
        try {
          const r = await fl({}, client);
          faults = r.library ? { rows: r.library.rows.length, stale: r.stale?.staleRows.length ?? 0 } : null;
        } catch {
          faults = null; // an unreadable library: the node still opens the window, which says why
        }
      }
      const host = designItemsHost({ id: d.id, label, ...(this.workspace ? { workspace: this.workspace } : {}), ...(folder ? { folder } : {}), ...(where ? { board: where } : {}), ...(lastDrc(d.id) ? { drc: lastDrc(d.id)! } : {}), ws });
      const items = designItems(this.requireEngine().state, { ...host, ...(this.addon["interconnect.get"] ? { interconnect: true } : {}), ...(faults !== undefined ? { faults } : {}) });
      return { ...items, ...(text ? { text: itemsText(items, { all: !!all }) } : {}) };
    },
    "cell.create": async ({ name, project, library, open }, client) => {
      // Q0045: libraries/testbenches/ takes only testbenches, made by make_testbench (sim.testbench.create) with what they test.
      if (library && RESERVED_LIBRARY_NAMES.has(library.toLowerCase())) throw new Error(`libraries/${library}/ is reserved for testbenches: make one with make_testbench (it writes what the bench tests and its slot)`);
      const also = this.nameFree(name, { project, library });
      return { ...(await this.createDesign(name, client, undefined, undefined, project, open !== false, library ? { library } : undefined)), ...also };
    },
    // A circuit that came with a part, as a cell of one's own (Qixi Q0596): its drawing and its simulation files, never its runs.
    "cell.copy": async ({ cell, project }, client) => {
      const ws = this.workspace, dirOf = (id: string) => { const c = ws && cellIndex(ws).find((x) => x.id === id); return c && ws ? join(ws, c.dir) : undefined; }, from = dirOf(cell);
      if (!ws || !from) throw new Error(`No cell "${cell}" in the knowledge base`);
      const sims = join(from, "views", "simulation");
      if ([from, join(from, "views"), join(from, "views", "schematic"), sims].some(isLink)) throw new Error(`${cell} is a link, or has one in it: links aren't followed`);
      const files = readProjectDir(join(from, "views", "schematic"), { remember: false });
      if (!files) throw new Error(`${cell} has no schematic to copy`);
      const meta = readCellReadme(readFileSync(join(from, "README.md"), "utf8"))?.meta, title = String(meta?.["title"] ?? cellNameOf(basename(from)));
      const { designId } = await this.createDesign(title, client, undefined, { project: loadProject(files).project, ref: `${title} (${cell})` }, project, false);
      const to = dirOf(designId)!;
      writeCellMeta(to, { copiedFrom: cell });
      for (const f of existsSync(sims) ? readdirSync(sims, { withFileTypes: true }) : []) if (f.isFile()) {
        mkdirSync(join(to, "views", "simulation"), { recursive: true });
        copyFileSync(join(sims, f.name), join(to, "views", "simulation", f.name));
      }
      return { designId };
    },
    "cell.named": ({ name, project, library, as }, client) => {
      const r = this.cellNamed(name, { project, library, as });
      for (const t of [r.there, r.also]) if (t) this.withWhose(client, t);
      return r;
    },
    // Examples (Q0062): cells that come with Qixi, copied whole into the knowledge base.
    "examples.list": ({ app }) => {
      const index = this.workspace ? cellIndex(this.workspace) : [];
      const examples = listExamples(this.workspace, app === "niulang" || (app === "zhinu" && this.features.isOn("niulang")), index);
      const from = app === "niulang" && this.workspace ? exampleCells(this.workspace, index) : undefined;
      return { examples: from ? examples.map((x) => ({ ...x, ...(from.has(x.id) ? { cells: from.get(x.id)! } : {}) })) : examples };
    },
    "examples.of": () => {
      const from = this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined, example = from && exampleOf(from);
      const shipped = example && shippedHash(example);
      return example ? { example, ...(shipped ? { shipped } : {}) } : {};
    },
    "examples.newer": async ({ cell }, client) => {
      const kb = this.workspace;
      const dir = !kb ? undefined : cell !== undefined ? ((c) => c && join(kb, c.dir))(resolveCell(kb, cell)) : this.design && ((d) => d && itemDir(d))(designDir(kb, this.design.id));
      const newer = kb && dir ? await exampleNews(kb, dir) : undefined;
      // One person's settings serve every knowledge base they open: two may hold a cell of the same id.
      if (newer) newer.key = `${fnv1a64(resolve(kb!))}/${newer.key}`;
      if (!newer || (this.prefs.get(personOf(client.actor)).exampleNews?.[newer.key] ?? 0) >= newer.version) return {};
      return { newer };
    },
    // Make it real (D0540): what is done and what is next, judged from the cell's files each time.
    "real.get": async (_p, client) => {
      const d = this.design;
      if (!d) throw new Error("No cell is open");
      this.flush();
      const wiring = await (async () => this.handlers["wiring.get"]({}, client))().catch(() => undefined);
      const drc = lastDrc(d.id);
      const steps = makeReal(await realFacts({ env: this.drcEnv(), ...(this.workspace ? { kb: this.workspace } : {}), ...(wiring ? { wiring } : {}), ...(drc ? { drc } : {}) }));
      return { steps, text: realText(steps) };
    },
    "examples.add": async ({ id, another }, client) => addExample(id, {
      kb: this.workspace, actor: client.actor,
      make: async (name, project, ref, build, group) => {
        const { designId } = await this.createDesign(name, client, build, { project, ref }, undefined, false, undefined, undefined, group);
        return { designId, dir: designDir(this.workspace!, designId)! };
      },
      told: (cells) => this.broadcast("kbChanged", { paths: cells.map((c) => `${c}/README.md`), items: { created: cells, removed: [] } }),
    }, another === true),
    "cell.export": async ({ force, symbolViews, row, notes }, client) => {
      const e = this.requireEngine(), d = this.design!;
      // A row of the cell's table (Qixi Q0007): KiCad 9.0.8 has no variants, so the row's unfitted parts are DNP
      // (`(dnp yes)`, sch_io_kicad_sexpr.cpp saveSymbol) and its changed values written, one export per row.
      const forRow = row ? projectForRow(this.workspace, this.workspace ? designDir(this.workspace, d.id) : undefined, e.state, row) : undefined;
      if (forRow?.simulation) throw new Error(`${row} is Simulation only: nothing is built as it, so it isn't exported (Qixi Q0022)`);
      const cellTable = this.workspaceCellTable();
      // Release rules (D0087): a person may have chosen to stop exports while the release check finds blockers.
      if (e.state.release?.block) {
        let sys: SystemProblem[] = [];
        try {
          // Blocks for other boards: their problems count like ERC's (D0125).
          const sn = this.addon["system.netlist"]; // only with the system add-on on (D0127)
          if (this.workspace && sn && systemBlocks(e.state).length) sys = ((await sn({}, client)) as { netlist: SystemNetlist }).netlist.problems;
        } catch {
          // no workspace or an unreadable board: the rest of the check still runs
        }
        const rc = releaseCheck(e.state, undefined, sys, releaseCells(this.partLibraries), this.maskHost.check().parts, cellTable);
        if (!rc.ok && !(force && client.actor.kind === "human")) {
          throw new Error(`${RELEASE_BLOCKED}: ${rc.blockers.length} blocker${rc.blockers.length > 1 ? "s" : ""} (see Release check). ${client.actor.kind === "human" ? "Export anyway to override." : "Only a person can export anyway; run release_check and tell them what's open."}`);
        }
      }
      this.flush();
      const base = this.workspace ? this.folderFor(d) : join(tmpdir(), "zhinu-export", d.id.replace(/[^\w.-]+/g, "_"));
      // The library parts' own footprints take their parts' 3D shapes along (Q0593).
      const exported = forRow?.project ?? e.state, partModels = new Map<string, PlacedModel[]>();
      const own = sheetInstances(exported).flatMap((i) => exported.sheets[i.file]!.symbols.map((x) => ({ refdes: x.annotations.find((a) => a.path === i.path)?.reference ?? x.fields["Reference"] ?? "", value: x.fields["Value"] ?? "", libId: (x.fields["Footprint"] ?? "").trim(), models: [] })));
      const parts = own.filter((x) => isPartFootprint(x.libId)), shapes = parts.length ? (await boardModels(this.modelsHost, parts, { own: true })).models : [];
      parts.forEach((x, i) => void (shapes[i] && !partModels.has(x.libId) && partModels.set(x.libId, shapes[i]!)));
      const r = exportDesign(exported, exportsDirOf(base, forRow?.row ? `kicad-${forRow.row.replace(/[^\w.-]+/g, "_")}` : "kicad"), d.own ? undefined : d.dir, { hasBoard: !!this.boardWhere(), partFootprint: (id) => this.partFootprint(id), partModels, ...(this.workspace ? { designFolder: base } : {}), ...(symbolViews ? { symbolViews } : {}), ...(notes ? { notes } : {}) });
      this.toDesign(d.id, "files", { designId: d.id });
      // The notes written as sheet text (Qixi Q0026): an export with notes says how many and which.
      return { ...r, ...(forRow?.checks ? { checks: forRow.checks } : {}), notes: notesSummary(notesForExport(e.state, "kicad", notes).notes) };
    },
    // The schematic as PDF, one file per page, with the notes picked for it (Qixi Q0026).
    "cell.exportPdf": async ({ notes }) => {
      const e = this.requireEngine(), d = this.design!;
      this.flush();
      const base = this.workspace ? this.folderFor(d) : join(tmpdir(), "zhinu-export", d.id.replace(/[^\w.-]+/g, "_"));
      const dir = exportsDirOf(base, "pdf");
      const r = await schematicPdfs(e.state, notes);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      for (const f of r.files) writeFileSync(join(dir, f.name), f.bytes);
      this.toDesign(d.id, "files", { designId: d.id });
      return { dir, files: r.files.map((f) => f.name), notes: notesSummary(r.notes) };
    },
    // JLC fab package (D0180, add-on "fab"): Gerbers + drill through kicad-cli, BOM and CPL in JLC's layout.
    "fab.jlc": async ({ excludeDnp, writer, row, notes, placeAsDrawn }, client) => {
      const d = this.design;
      if (!d) throw new Error("Open a cell first");
      const where = this.boardWhere();
      const pcb = where?.names.find((n) => n.endsWith(".kicad_pcb"));
      // Zhinü's own writers (D0276) plot the layout the DRC checks: the design's layout database first.
      // A layout of its own that can't be read is an error, never a quiet package from an older .kicad_pcb.
      const env = this.drcEnv(), hasOwn = !!env.folder && hasLayout(layoutDirOf(env.folder));
      const own = writer !== "kicad" ? await drcLayout(env).catch((e: Error) => { if (hasOwn) throw e; return undefined; }) : undefined;
      // The parts' fields as the schematic has them now (MPN, LCSC, JLC rotation…): bound after the board was started,
      // they aren't on its footprints (dry run 2: the BOM had no LCSC numbers). KiCad's Update PCB copies them too.
      // A config (Qixi Q0022, BOM & configs → Export BOM… JLC): its values, and its parts not fitted are DNP.
      const applied = row && this.engine ? projectForRow(this.workspace, this.workspace ? designDir(this.workspace, d.id) : undefined, this.engine.state, row) : undefined;
      if (applied?.simulation) throw new Error(`${row} is Simulation only: Export BOM… and the release check refuse it`);
      const state = applied ? applied.project : this.engine?.state;
      // Parts the config takes out ("none") aren't on its schematic at all: DNP too, or they'd be placed (review of g10).
      const kept = applied ? schematicRefs(applied.project) : undefined;
      const dropped = kept && this.engine ? new Set([...schematicRefs(this.engine.state)].filter((r) => !kept.has(r))) : undefined;
      const layout = own?.from === "layout" ? withSchematicFields(own.db, state, dropped?.size ? { dropped } : {}) : undefined;
      if (row && !layout) throw new Error("A config's JLC package is written from the layout database (Zhinü's own writers); this cell's board is only a KiCad file");
      if ((!where || !pcb) && !layout) throw new Error("The cell has no routed .kicad_pcb or layout: attach it (Layout window → Open…), or link the KiCad project that has one");
      this.flush();
      const base = this.workspace ? this.folderFor(d) : join(tmpdir(), "zhinu-export", d.id.replace(/[^\w.-]+/g, "_"));
      // One package per config, side by side (as export.kicad's kicad-<row>): Export BOM… writes every Build config in turn.
      const outDir = exportsDirOf(base, jlcFolder(applied?.row));
      const source = layout ? own!.files[0]! : join(where!.dir, pcb!);
      // Who is fitted: the schematic as the config builds it, and the schematics of the cells placed here as they are now.
      const config = { notFitted: applied?.notFitted, dropped };
      const placed = layout ? fittingsOf(own!.db, state, this.otherCells(), config) : undefined;
      // A board that is only a KiCad file: a mark in either counts, so only what the schematic leaves out is said.
      const fittings = placed?.of ?? (state ? new Map([...schematicFittings(state, config)].filter(([, f]) => f !== "fitted")) : undefined);
      const cellsOld = layout ? this.layoutEd.cellsOld() : undefined;
      const marksUnsure = placed && fittingsText(placed);
      const remark = hasOwn && !layout ? `This package is of the KiCad file ${pcb}, not of the cell's own layout, which may differ from it.` : [own?.flips, cellsOld, marksUnsure].filter(Boolean).join(" ");
      const fabNotes = this.engine ? notesForExport(this.engine.state, "fab", notes).notes : [];
      // A cell with configs: the layout on the board may be the one of another config, or of the drawing.
      const cellsHere = this.otherCells(), otherCells = layout && state && cellsHere && this.workspaceCellTable()?.table?.rows.length ? otherCellsPlaced(own!.db, state, cellsHere) : [];
      const asBuilt: CellAsBuilt = (cell, config) => {
        const r = projectForRow(this.workspace, cell.dir, cell.project, config);
        return r.by && r.row !== undefined ? { row: r.row, project: r.project, partConfigs: r.by.partConfigs, ...(r.simulation ? { simulation: true } : {}) } : undefined;
      };
      const otherwise = layout && state && this.workspace ? builtOtherwise(own!.db, state, applied?.by?.partConfigs ?? {}, cellsHere, asBuilt) : [];
      const numbersInDoubt = state ? numberDoubts(state).filter((x) => x.refs.some((r) => !["config", "marked"].includes(fittings?.get(r) ?? ""))).map((x) => x.text) : [];
      const what: FabPackageOptions = { outDir, ...(numbersInDoubt.length ? { numbersInDoubt } : {}), partFootprint: (id) => this.partFootprint(id), ...(otherwise.length ? { builtOtherwise: otherwise } : {}), ...(otherCells.length ? { otherCells } : {}), ...(applied?.by ? { config: applied.by } : {}), technologies: workspaceTechnologies(this.workspace), ...(writer ? { writer } : {}), ...(remark ? { remark } : {}), ...(layout ? { layout, pours: own!.pours ?? {}, name: d.id.replace(/[^\w.-]+/g, "_") } : {}), ...(excludeDnp !== undefined ? { excludeDnp } : {}), ...(fittings ? { fittings } : {}), ...(this.parts.jlc.status().imported ? { jlcInfo: (c: string) => this.parts.jlc.info(c) } : {}) };
      // A block with another cell's layout on the board is refused; going on is a person's to say, so an agent's is asked for.
      const yes = placeAsDrawn && client.actor.kind !== "agent" ? { placeAsDrawn } : {};
      const r = await writeJlcFabPackage(source, { ...what, ...yes }).catch(async (e: Error) => {
        if (!placeAsDrawn || yes.placeAsDrawn || !e.message.startsWith(JLC_DRAWN_IN_PLACE)) throw e;
        await this.askItsPerson(client, { tool: "fab", title: `Write the JLC files ${row ? `for config ${row} ` : ""}with the parts of the cells that are on the board`, detail: e.message.slice(JLC_DRAWN_IN_PLACE.length).trim() });
        return writeJlcFabPackage(source, { ...what, placeAsDrawn: true });
      });
      // Notes for the fab (Qixi Q0026): the ones picked for the fab package, as notes.txt beside the files; none, no file.
      const notesFile = join(outDir, "notes.txt");
      if (fabNotes.length) writeFileSync(notesFile, `${fabNotes.map((n) => `${n.text}${n.about.length ? `\n  (about ${n.about.join(", ")})` : ""}`).join("\n\n")}\n`);
      else rmSync(notesFile, { force: true });
      this.toDesign(d.id, "files", { designId: d.id });
      return {
        notes: notesSummary(fabNotes),
        dir: outDir, files: [r.gerberZip, r.bom, r.cpl, r.report, ...(fabNotes.length ? [notesFile] : [])].map((f) => basename(f)), text: r.text, ok: r.check.ok, problems: r.check.problems,
        placements: r.assembly.cpl.length, bomLines: r.assembly.bom.length, noLcsc: r.assembly.noLcsc, unfitted: r.assembly.unfitted, notInConfig: r.assembly.notInConfig, markedOnBoardOnly: r.assembly.markedOnBoardOnly, ...(r.numbers.length ? { numbers: r.numbers } : {}), ...(cellsOld ? { cellsOld } : {}), ...(marksUnsure ? { marksUnsure } : {}),
        corrected: r.assembly.cpl.filter((c) => c.correction).map((c) => c.designator), ...(r.library ? { library: r.library } : {}),
      };
    },
    // DRC + LVS (D0266–D0268): packages/server/src/drc-host.ts; the checks are @zhinu/board's.
    "layout.drc.run": async (params, client) => {
      // The GF180 sample needs no design; its result isn't the design's last check.
      if (params.sample) return runDesignDrc(this.design ? this.drcEnv() : { designId: "" }, params, client.actor);
      const env = this.drcEnv();
      const r = await runDesignDrc(env, params, client.actor);
      this.toDesign(env.designId, "drc", { designId: env.designId, by: r.by });
      return r;
    },
    "layout.drc.get": () => (this.design ? lastDrc(this.design.id) ?? null : null),
    // Fab files from Zhinü's own writers (D0275): packages/server/src/fab-host.ts.
    "layout.fab.write": async ({ dir, layers, sample }, client) => {
      const d = this.design;
      if (!d && !sample) throw new Error("Open a cell first (or write the GF180 sample: sample \"gf180\")");
      if (d) this.flush();
      const base = d ? (this.workspace ? this.folderFor(d) : join(tmpdir(), "zhinu-export", d.id.replace(/[^\w.-]+/g, "_"))) : join(tmpdir(), "zhinu-export", "gf180-sample");
      const env = d ? this.drcEnv() : { designId: "" };
      const r = await writeDesignFabFiles(env, { ...(dir ? { dir } : {}), defaultDir: d ? exportsDirOf(base, sample ? "gds" : "fab") : join(base, "exports", sample ? "gds" : "fab"), ...(layers ? { layers } : {}), ...(sample ? { sample } : {}), by: client.actor.kind === "agent" ? client.actor.model : client.actor.id });
      if (d) this.toDesign(d.id, "files", { designId: d.id });
      return r;
    },
    "layout.fab.get": () => (this.design ? lastFabFiles(this.design.id) ?? null : null),
    "layout.drc.rules": async ({ sample }) => {
      const { rules, text } = await drcRules(sample && !this.design ? { designId: "" } : this.drcEnv(), sample);
      return { text, count: rules.rules.length, sources: rules.sources.map((x) => x.text), warnings: rules.warnings };
    },
    "layout.drc.waive": ({ finding, reason }, client) => {
      const env = this.drcEnv();
      const waiver = waiveFinding(env, finding, reason, client.actor);
      this.toDesign(env.designId, "drc", { designId: env.designId, by: waiver.by });
      return { waiver };
    },
    "layout.drc.keepWaiver": ({ finding }, client) => {
      const env = this.drcEnv();
      const waiver = keepWaiver(env, finding, client.actor);
      this.toDesign(env.designId, "drc", { designId: env.designId, by: waiver.by });
      return { waiver };
    },
    "layout.drc.unwaive": ({ finding }, client) => {
      const env = this.drcEnv();
      const removed = unwaive(env, finding, client.actor);
      if (removed) this.toDesign(env.designId, "drc", { designId: env.designId, by: client.actor.kind === "human" ? client.actor.id : client.actor.model });
      return { removed };
    },
    // Layout review (D0095): plain code over the design's board; findings as overlays on both views.
    "layout.review": async ({ show, reading }, client) => {
      const e = this.requireEngine();
      const b = await this.designBoard();
      if (!b) throw new Error("The cell has no routed board to review: attach the .kicad_pcb (Layout window → Open board), or link the KiCad project that has one");
      const review = reviewLayout(e.state, b.board, this.netlist());
      let overlays = 0;
      if (show !== false) {
        const add = reviewOverlays(review);
        e.dispatch(client.actor, [{ type: "overlay.clear", args: { group: REVIEW_GROUP } }, ...add.map((o) => ({ type: "overlay.add", args: o }))], { why: "layout review (plain code, D0095)" });
        overlays = add.length;
      }
      if (!reading) return { review, text: describeLayoutReview(review), overlays };
      // Names and rows (D0596), for agents: in words, never marked on the person's board.
      const { db } = await drcLayout(this.drcEnv()), read = db.technology.kind === "pcb" ? reviewReading(db) : undefined;
      return { review, text: [describeLayoutReview(review), ...(read ? [describeReading(read)] : [])].join("\n"), overlays, ...(read ? { reading: read } : {}) };
    },
    // Placement from the board sketch (D0094): plain code, sized from KiCad's library when it's installed.
    "layout.placement.plan": ({ sketch, shapes }, client) => {
      const e = this.requireEngine();
      const { sketch: k, plan, command } = placementProposal(e.state, sketch, this.footprintSizes(), shapes);
      e.dispatch(client.actor, command, { why: `placement from board sketch "${k.name}"` });
      return { sketch: k.id, placed: plan.parts.length, unplaced: plan.unplaced.length, text: describePlacement(plan) };
    },
    "cell.importNetlist": async ({ name, text, path, another, named }, client) => {
      const content = text ?? (path ? readFileSync(path, "utf8") : undefined);
      if (content === undefined) throw new Error("Give the netlist's text or the path of its file");
      const data = parseNetlist(content);
      const base = name?.trim() || (path ? basename(path).replace(/\.[^.]+$/, "") : "");
      const opened = await this.importedCell(base, `Imported ${NETLIST_KINDS[data.format].label}`, client, { hash: filesHash([new TextEncoder().encode(content)]), another, named, build: (e) => {
        e.dispatch(client.actor, netlistCommands(data, e.state.rootFile), { why: `drawn from a ${NETLIST_KINDS[data.format].label}${path ? ` (${path})` : ""}` });
      } });
      return { ...opened, format: data.format, parts: data.parts.length, nets: data.nets.length, warnings: data.warnings };
    },
    "cell.importProject": ({ name, project, ref, hash, another, named }, client) => this.importedCell(name, `${/^(Altium|KiCad|PADS Logic|OrCAD):/.exec(ref)?.[1] ?? "Imported"} design`, client, { hash, another, named, from: { project, ref } }),
    "cell.importAltium": async ({ paths, name, another }, client) => {
      const files: Record<string, Uint8Array> = {};
      for (const p of paths) files[basename(p)] = new Uint8Array(readFileSync(p));
      const base = name?.trim() || basename(paths[0]!).replace(/\.schdoc$/i, "");
      const r = importAltium(files, base);
      const opened = await this.importedCell(base, "Imported design", client, { hash: filesHash(Object.values(files)), another, from: { project: r.project, ref: paths.join(", ") } });
      return { ...opened, warnings: r.warnings, parts: Object.values(r.project.sheets).reduce((n, d) => n + d.symbols.length, 0) };
    },
    "cell.importPads": async ({ path, name, another }, client) => {
      const base = name?.trim() || basename(path).replace(/\.[^.]+$/, "");
      const bytes = new Uint8Array(readFileSync(path)), r = importPadsLogic(bytes, base);
      const opened = await this.importedCell(base, "Imported design", client, { hash: filesHash([bytes]), another, from: { project: r.project, ref: path } });
      return { ...opened, warnings: r.warnings, parts: Object.values(r.project.sheets).reduce((n, d) => n + d.symbols.length, 0) };
    },
    "cell.importOrcad": async ({ path, name, another }, client) => {
      const base = name?.trim() || basename(path).replace(/\.dsn$/i, "");
      const bytes = new Uint8Array(readFileSync(path)), r = importOrcad(bytes, base);
      const opened = await this.importedCell(base, "Imported design", client, { hash: filesHash([bytes]), another, from: { project: r.project, ref: path } });
      return { ...opened, warnings: r.warnings, parts: Object.values(r.project.sheets).reduce((n, d) => n + d.symbols.length, 0) };
    },
    "cell.exportNetlist": ({ format, row }) => {
      const e = this.requireEngine(), d = this.design!;
      // A row of the cell's table (Qixi Q0007): a netlist for PCB and LVS tools keeps its unfitted parts, as KiCad 9's
      // exporters do (netlist_exporter_xml.cpp marks them `dnp`; orcadpcb2 / pads / cadstar / allegro skip only
      // `exclude_from_board`), so designators stay the same across rows; the row's changed values are in. Only the
      // simulation (sim.netlist row) leaves them out.
      const forRow = row ? projectForRow(this.workspace, this.workspace ? designDir(this.workspace, d.id) : undefined, e.state, row) : undefined;
      const text = exportNetlist(forRow?.project ?? e.state, format);
      const ext = { orcadpcb2: ".net", pads: ".asc", cadstar: ".frp", cdl: ".cdl", protel: ".net", allegro: ".net", edif: ".edf" }[format];
      const dir = exportsDirOf(this.workspace ? this.folderFor(d) : join(tmpdir(), "zhinu-export", d.id.replace(/[^\w.-]+/g, "_")), format);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `${basename(e.state.rootFile).replace(/\.kicad_sch$/, "") || "netlist"}${forRow?.row ? `-${forRow.row.replace(/[^\w.-]+/g, "_")}` : ""}${ext}`);
      writeFileSync(file, text);
      this.toDesign(d.id, "files", { designId: d.id });
      return { file, text };
    },
    /**
     * Bring edits made in KiCad back (D0052): from whichever is newer, the
     * KiCad files the design came from or Zhinü's own export
     * (exports/kicad/, e.g. opened and changed in KiCad).
     */
    "cell.reimport": async (_p, client) => {
      const e = this.requireEngine(), d = this.design!;
      if (!d.own && !this.linked(d)) throw new Error(d.copyOnly ? "The KiCad original of this cell is gone; Zhinü's copy is all there is." : "This cell is unlinked from its KiCad original, so Zhinü doesn't read it. Link it again first (Files › KiCad original).");
      const root = e.state.rootFile;
      const candidates: string[] = [];
      if (!d.own && !d.copyOnly) candidates.push(d.dir);
      const mine = this.workspace ? designDir(this.workspace, d.id) : undefined;
      if (mine) candidates.push(exportsDirOf(mine, "kicad"), join(mine, "exports", "kicad"));
      const found = candidates.filter((dir) => existsSync(join(dir, root))).sort((a, b) => statSync(join(b, root)).mtimeMs - statSync(join(a, root)).mtimeMs);
      if (!found.length) throw new Error(d.own ? "Nothing to bring back yet: export to KiCad first (Ctrl+Shift+E), change it in KiCad, then re-import." : `Can't find ${root} any more`);
      const dir = found[0]!;
      const texts = new Map<string, string>();
      const incoming = await importKicadSchematic(root, async (f) => {
        const file = normalize(join(dir, f));
        if (!isInside(file, dir)) throw new Error(`Not allowed: ${f}`);
        const text = readFileSync(file, "utf8");
        texts.set(f, text);
        return text;
      });
      const { report, sheets } = mergeKicad(e.state, incoming);
      const from = join(dir, root);
      // KiCad knows nothing of libraries: a value typed there left the old one's order number beside it (D0557).
      const order = reimportCommands(this.partLibraries, e.state, sheets);
      const r = e.dispatch(client.actor, [{ type: "kicad.reimport", args: { sheets: incoming.sheets, ref: from } }, ...order.commands], { why: [`re-imported from ${from}`, ...order.notes].join(" · ") });
      this.sources = texts;
      this.tellOrder(client.actor, order.notes);
      return { from, seq: r.txn.seq, ...report, ...(order.notes.length ? { notes: order.notes } : {}) };
    },
    /** Link this KiCad copy to its original, or cut it loose (D0058). */
    "cell.setLinked": ({ linked }) => {
      const e = this.requireEngine(), d = this.design!;
      if (d.own || d.copyOnly) throw new Error(d.own ? "This cell was made in Zhinü; it has no KiCad original." : "The KiCad original of this cell is gone.");
      if (!this.workspace) throw new Error("No knowledge base");
      this.flush();
      this.boardCache = undefined; // the KiCad board is used only while linked (D0071)
      // Unlinked, the saved copy is all there is: make sure it exists.
      const dir = this.folderFor(d);
      if (!existsSync(join(dir, "schematic.jsonl")) && !existsSync(join(dir, "project.json"))) {
        writeProjectDir(dir, saveProject(e.state, this.savedHistory));
        const od = this.od;
        if (od?.cellDir) od.onDisk = drawingOnDisk(join(this.workspace, od.cellDir));
      }
      setLinked(dir, linked);
      if (!linked) this.sources = new Map();
      this.toDesign(d.id, "files", { designId: d.id });
      return { linked };
    },
    "files.list": (_p, client) => {
      const everything = this.listAllFiles(), signedIn = this.gate?.signIn && this.workspace ? this.standing(client)?.person : undefined;
      let all = everything;
      if (signedIn !== undefined) {
        const theirs = chatFilesOf(this.workspace!, this.named(client, signedIn)), at = everything.design ? relKey(this.workspace!, everything.design.dir) : "";
        all = withoutChats(everything, (root, path) => theirs(root === "kb" ? path : `${at}/${path}`));
      }
      if (this.standing(client)?.level === "owner" || !all.kb) return this.standing(client)?.level === "owner" ? all : {};
      // Someone signed in who isn't the owner (Q0058): the projects and libraries, not the chats, records or the KiCad source on this computer's disk.
      const { source: _owners, ...rest } = all;
      return { ...rest, kb: { ...all.kb, files: all.kb.files.filter((f) => sharedKbPath(f.path) || (signedIn !== undefined && this.ownCapture(signedIn, f.path))) } };
    },
    // The Knowledge wiki (Qixi Q0043, batch 38 b6): pages derived from a cell's knowledge folder, its Talk and History.
    ...wikiHandlers({
      workspace: () => (this.workspace && isKb(this.workspace) ? this.workspace : undefined),
      openCell: () => {
        if (!this.workspace || !this.design) return undefined;
        // A cell opened from a fixture or a KiCad copy has no folder until its first save.
        const d = designDir(this.workspace, this.design.id) ?? (this.flush(), designDir(this.workspace, this.design.id));
        return d ? dirname(placeOf(d, "knowledge")) : undefined;
      },
      engine: () => this.engine,
      cellDir: (id) => {
        const d = this.workspace ? designDir(this.workspace, id) : undefined;
        return d ? dirname(placeOf(d, "knowledge")) : undefined;
      },
      flush: () => this.flush(),
      dispatch: (actor, call, why) => this.dispatchFrom(actor, call as never, why),
    }),
    "kb.about": async ({ part, net, ref }, client) => {
      if (!this.workspace || !isKb(this.workspace)) return { title: ref ?? part ?? net ?? "", groups: [], pointsHere: [] };
      this.flush(); // knowledge added a moment ago is on disk before the knowledge base reads it
      const d = this.design;
      const dir = d ? designDir(this.workspace, d.id) : undefined;
      const key = dir ? designKey(relKey(this.workspace, dir)) : "";
      const lookup = part ? `part:${part}` : net ? `net:${key}/${net}` : ref ?? "";
      const title = part ? refOfSymbol(this.requireEngine().state, part) : net ? `net ${net}` : lookup;
      // A part or net of this design: only what's about this design's one, not the same name in other designs (D0210).
      const ws = this.workspace;
      const rel = (x: string) => relative(ws, itemDir(x)).split(sep).join("/");
      const scope = (part || net) && dir ? { here: rel(dir), others: scanWorkspace(ws).map((w) => rel(w.dir)) } : undefined;
      const { kb, gone } = await this.kbSeenBy(client);
      return kbAbout(kb, lookup, title, scope, gone);
    },
    "kb.pointsHere": async ({ path }, client) => {
      if (!this.workspace || !isKb(this.workspace)) return { pointsHere: [] };
      this.flush();
      const { kb, gone } = await this.kbSeenBy(client);
      return { pointsHere: kbPointsHere(kb, path, gone) };
    },
    "kb.problemsFor": async ({ ids }, client) => {
      if (!this.workspace || !isKb(this.workspace) || !ids.length) return { text: "", codes: [] };
      const t0 = performance.now();
      this.flush();
      const { kb: { index }, hides, gone } = await this.kbSeenBy(client);
      const mine = new Set(ids);
      const problems = (hides ? findingsSeen(index, hides.mine, gone) : index.findings).filter((f) => f.severity !== "info" && ((f.node && mine.has(f.node)) || (f.others ?? []).some((o) => mine.has(o))));
      const codes = problems.map((p) => p.code);
      if (client.actor.kind === "agent") {
        recordWrite(this.workspace, { at: host.now(), by: client.actor.model, model: client.actor.model, id: ids.join(","), mode: index.ownership?.mode ?? "warn", outcome: "written", codes, ms: Math.round(performance.now() - t0), retry: false });
      }
      return { text: problems.length ? `The knowledge base reports ${problems.length} problem(s) with them:\n${problems.map((p) => `- ${adviceFor(p)}`).join("\n")}` : "", codes };
    },
    "kb.resolve": async ({ ref }, client) => {
      if (!this.workspace || !isKb(this.workspace)) return {};
      this.flush();
      const { kb: { index }, gone } = await this.kbSeenBy(client);
      const t = kbResolve(index, ref).find((x) => "node" in x && !gone.has(x.node.id));
      return t && "node" in t ? { path: t.node.path } : {};
    },
    // e19 (Qixi Q0012): observations, doubts, attempts, … at the lowest level that holds all they are about.
    // Verify with another model (Qixi Q0040): a model other than the author's gives its own verdict on items of the open
    // cell's knowledge, one question each, recorded as that model's verdicts; a person's word still settles each.
    "knowledge.verifyWithModel": async ({ targets, kind, model }, client) => {
      const engine = this.engine;
      if (!engine) throw new Error("Open a cell first");
      const person = personOf(client.actor);
      const look = this.chat.verifier(person, model, this.aiOf(client)), { actor } = look;
      if (client.actor.kind === "agent" && client.actor.model === actor.model) throw new Error(`${actor.model} is the asking agent's own model: choose another (model) so the second look is another model's (Q0040)`);
      const verifier: Actor = { ...actor, ...(client.actor.role ? { role: client.actor.role } : {}) };
      const { items, skipped } = verifyCandidates(engine.state, actor.model, { ...(targets ? { targets } : {}), ...(kind ? { kind } : {}) });
      const verdicts: { id: string; title: string; verdict: "verified" | "disputed"; note: string }[] = [];
      const failed: { id: string; why: string }[] = [];
      for (const it of items) {
        try {
          const answer = await this.chat.secondLook(look, verifyPrompt(engine.state, it.id), VERIFY_SYSTEM);
          const v = parseVerdict(answer);
          if ("error" in v) {
            failed.push({ id: it.id, why: v.error });
            continue;
          }
          // The item may have changed or been settled while the model thought: the engine checks again.
          const cmd = v.verdict === "verified" ? "provenance.verify" : "provenance.dispute";
          this.dispatchFrom(verifier, { type: cmd, args: { target: it.id, note: v.note, how: "re-derived" } } as never, `a second look by ${actor.model}, asked by ${person}`);
          verdicts.push({ id: it.id, title: it.title, verdict: v.verdict, note: v.note });
        } catch (e) {
          failed.push({ id: it.id, why: e instanceof Error ? withoutAsk(e.message) : String(e) });
        }
      }
      const ok = verdicts.filter((v) => v.verdict === "verified").length;
      const message = `${actor.model}: ${ok} verified, ${verdicts.length - ok} disputed${failed.length ? `, ${failed.length} without an answer` : ""}${skipped.length ? `, ${skipped.length} skipped` : ""}. A person's verdict still settles each.`;
      return { model: actor.model, provider: actor.provider, verdicts, skipped, failed, message };
    },
    "knowledge.record": async ({ kind, about, text, title, fields, links, level, unit }, client) => {
      // One knowledge home per cell (Qixi Q0037): "schematic" and "cell" are the same file, the open cell's
      // knowledge.jsonl, written through its session so its save never drops the node (and undo knows it).
      const asked = level ?? (unit ? "unit" : "cell");
      const lvl = asked === "schematic" || (asked === "cell" && this.engine) ? "schematic" : asked;
      if (!/^[a-z][a-z0-9-]*$/.test(kind)) throw new Error(`kind "${kind}": a plain lower-case word (e.g. observation, doubt, attempt)`);
      // The node's own envelope isn't a field to set: an id would replace someone's node, a status retire it (people
      // only, knowledge.node.status), provenance is stamped by the writer.
      const reserved = Object.keys(fields ?? {}).filter((k) => ["id", "kind", "about", "title", "text", "links", "prov", "provenance", "status", "statusHistory", "basis"].includes(k));
      if (reserved.length) throw new Error(`fields can't set ${reserved.join(", ")}`);
      // Experience (Qixi Q0042): a person writes it freely; an agent only with evidence it can cite (a diagnosis, a
      // capture, a run, a person's words quoted), never generalised beyond it (no invented claims, Ben 2026-12-14).
      if (kind === "experience" && client.actor.kind !== "human" && !(typeof fields?.evidence === "string" && fields.evidence.trim()) && !(Array.isArray(fields?.evidence) && fields.evidence.length)) throw new Error("an agent records experience only with the evidence it cites (fields.evidence: a diagnosis, a capture, a run, or the person's words quoted); say no more than it shows");
      // A published project that uses the cell (Qixi Q0597): its address, the day it was read, a schematic fixed to a commit.
      const unused = kind === USED_IN_KIND ? usedInProblem({ ...fields, kind, id: "used-in" }) : undefined;
      if (unused) throw new Error(unused);
      // A probe's value comes from its source, never a number of an agent's own (Qixi Q0042).
      if ((kind === "probe" || kind === "expected") && client.actor.kind !== "human") throw new Error("record a probe with add_knowledge (kind probe, with its source), so its value is read from the run, capture or datasheet");
      const ws = this.workspace;
      const dir = ws && this.design ? designDir(ws, this.design.id) : undefined;
      // Amending a node (Qixi Q0013, batch 28 review): people only, as Niulang's intent.add. An agent writes it down only
      // with the person's words quoted (`fields.words`); the old node must exist, and the changed parts be about it.
      const amends = (links ?? []).filter((l) => l.rel === "amends");
      if (amends.length) {
        if (amends.length > 1) throw new Error("amend one node at a time");
        const words = typeof fields?.words === "string" ? fields.words.trim() : "";
        if (client.actor.kind !== "human" && !words) throw new Error("only a person changes what was said: quote their words (words) to amend a node");
        const parts = Array.isArray(fields?.parts) ? (fields.parts as { subject?: unknown }[]) : [];
        if (!parts.length) throw new Error("name the changed part: parts [{about, value}]");
        const to = amends[0]!.to;
        const local = this.engine?.state.knowledgeNodes?.[to] as { about?: { subject?: string }[] } | undefined;
        const indexed = !local && ws && isKb(ws) ? (await openZhinuKb(ws)).index.nodes[to] : undefined;
        const old = local ?? indexed;
        if (!old) throw new Error(`no node "${to}" to amend (get_knowledge lists ids)`);
        const had = new Set((old.about ?? []).map((a) => a.subject).filter(Boolean));
        const outside = parts.map((x) => String(x.subject ?? "")).filter((x) => !had.has(x));
        if (outside.length) throw new Error(`${to} isn't about ${outside.join(", ")}: record a new node instead of amending it`);
      }
      if (lvl === "schematic") {
        const r = this.dispatchFrom(client.actor, { type: "knowledge.node.add", args: { kind, about, text, ...(title ? { title } : {}), fields: fields ?? {}, links: links ?? [] } }, `recording ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}`);
        const id = r.created[0]!;
        // The file of the record's kind (Qixi Q0042).
        const rel = ws && dir ? relative(ws, placeOf(dir, `knowledge/${knowledgeFileOf(kind)}`)).split(sep).join("/") : `knowledge/${knowledgeFileOf(kind)}`;
        return { id, path: rel, message: `Recorded ${kind} ${id} in the cell's knowledge (${rel}).` };
      }
      if (!ws || !isKb(ws)) throw new Error("Knowledge outside the open cell needs a knowledge base; this server has none");
      const cell = dir ? cellOfDesignDir(relative(ws, dir).split(sep).join("/")) : undefined;
      const project = cell ? cell.split("/").slice(0, 2).join("/") : undefined;
      const path =
        lvl === "kb" ? "knowledge/knowledge.jsonl"
        : lvl === "project" ? (project?.startsWith(`${PROJECTS_DIR}/`) && project !== cell ? `${project}/knowledge/knowledge.jsonl` : undefined)
        : lvl === "unit" ? (unit ? `production/units/${unit}/knowledge/knowledge.jsonl` : undefined)
        : cell !== undefined ? `${cell ? `${cell}/` : ""}knowledge/knowledge.jsonl` : undefined;
      if (!path) throw new Error(lvl === "unit" ? "Give the unit's serial" : `No ${lvl} here: open a cell first`);
      this.flush();
      const { index } = await openZhinuKb(ws);
      const id = shortNodeId((x) => !!index.nodes[x]);
      const node = { id, kind, ...(about.length ? { about } : {}), ...(title ? { title } : {}), text, ...(fields ?? {}), ...(links?.length ? { links } : {}) };
      const r = await writeNode(ws, { path, node }, writerOf(client.actor));
      if (!r.written) throw new Error(r.message);
      return { id, path: r.path ?? path, message: r.message }; // the kind's file (Qixi Q0042)
    },
    "kb.check": async ({ all }, client) => {
      if (!this.workspace || !isKb(this.workspace)) return { text: "The workspace isn't a knowledge base yet." };
      this.flush();
      const hides = this.hidesCaptures(client);
      const hidden = keptFrom(hides?.mine), shown = (f: { path: string }) => !hides || !hidden(f.path);
      const cellIds = cellIdFindings(this.workspace).filter(shown).map((f) => `  error ${f.code}  ${f.path}: ${f.message}`);
      const jsonl = jsonlFindings(this.workspace).filter(shown).map((f) => `  warning ${f.code}  ${f.path}: ${f.message}`);
      const benches = testbenchFindings(this.workspace).filter(shown).map((f) => `  ${f.severity} ${f.code}  ${f.path}: ${f.message}`); // Q0045
      const models = [...modelNotReportedFindings(this.workspace), ...drawingsLeftBehindFindings(this.workspace)].filter(shown).map((f) => `  warning ${f.code}  ${f.path}: ${f.message}`); // batch 33 c8; batch 35 r1 (kb v15's leftovers)
      models.push(...[...knowledgeKindFindings(this.workspace), ...viewFolderFindings(this.workspace)].filter(shown).map((f) => `  warning ${f.code}  ${f.path}: ${f.message}`)); // Q0042
      const { index } = await openZhinuKb(this.workspace);
      return { text: [formatCheck(index, { all: !!all, ...(hides ? { unseen: unseenBy(index, hides.mine) } : {}) }), ...cellIds, ...jsonl, ...benches, ...models].join("\n") };
    },
    // Qixi Q0011: what a git merge left undecided in the .jsonl files, shown as Before / After.
    "kb.conflicts": ({ cell }) => {
      if (!this.workspace || !isKb(this.workspace)) return { conflicts: [] };
      let under = "";
      if (cell) {
        const dir = designDir(this.workspace, cell);
        if (!dir) return { conflicts: [] };
        under = relative(this.workspace, itemDir(dir)).split(sep).join("/");
        if (under.startsWith("..")) return { conflicts: [] };
      }
      return { conflicts: listConflicts(this.workspace, under) };
    },
    // Through the session like any command (agents call it too: kb_resolve_conflict): the path is checked (a .jsonl of
    // the knowledge base, outside chat / derived / history / _kb/local), the decision is a history line with the
    // caller's provenance, and the views holding that file reload it (kbFileListeners; F1–F3 register their stores).
    "kb.conflicts.resolve": ({ file, id, take }, client) => {
      if (!this.workspace || !isKb(this.workspace)) throw new Error("The workspace isn't a knowledge base.");
      this.flush();
      const a = client.actor;
      const by = a.kind === "agent" ? { kind: "agent", model: a.model, ...(a.onBehalfOf ? { for: a.onBehalfOf } : {}) } : { kind: "human", id: a.id };
      const r = resolveConflictInFile(this.workspace, file, id, take === "after" ? "theirs" : "ours", { by, at: host.now() });
      for (const l of this.kbFileListeners) l(join(this.workspace, r.file));
      return { file: r.file };
    },
    "files.read": ({ root, path }) => {
      const full = this.folderPath(root, path);
      // A file just made is written up to 0.8 s later (scheduleSave): save now rather than say it isn't there (batch 46).
      if (!existsSync(full)) this.flush();
      if (statSync(full).size > 30 * 1024 * 1024) throw new Error("File too large to show");
      return { text: readFileSync(full, "utf8") };
    },
    // Big plots (D0464): a file too big to send whole is summarised on the server and read by range.
    "plot.big.open": async ({ fileId, title, always }, client) => {
      const r = await this.bigPlots.open(this.plotFilePath(fileId, client.actor), client.id, title, always);
      if (!this.clients.has(client.id)) this.bigPlots.closeOwner(client.id); // gone while the file's head was read
      return r;
    },
    "plot.big.info": ({ id }) => this.bigPlots.info(id),
    "plot.big.view": ({ id, x0, x1, columns, traces }) => this.bigPlots.view(id, x0, x1, columns, traces),
    "plot.big.close": ({ id }) => (this.bigPlots.close(id), null),
    // A run by its signals (D0587): names first, then the ones a window shows.
    "plot.run.open": ({ fileId, plot, title, beside }, client) => openRun(this.plotFilePath(fileId, client.actor), this.runNaming(fileId, client), { plot, title, beside }),
    "plot.run.columns": ({ fileId, plot, rev, names, view, x }, client) => runSignals(this.plotFilePath(fileId, client.actor), this.runNaming(fileId, client), { plot, rev, names, ...(view ? { view } : {}), ...(x ? { x } : {}) }),
    "plot.why": async ({ fileId }, client) => {
      const why = await openWhyOfFile(this.plotFilePath(fileId, client.actor));
      return why ? { why } : {};
    },
    "files.readBytes": ({ root, path }) => {
      const full = this.folderPath(root, path);
      if (statSync(full).size > 100 * 1024 * 1024) throw new Error("File too large to open");
      return { base64: readFileSync(full).toString("base64") };
    },
    // A plot file's view as its own file beside it (D0123, D0124): nothing else is written.
    "files.writePlotView": async ({ root, path, view, ops, plot }, client) => {
      if (root !== "design" && root !== "kb" && root !== "workspace") throw new Error('root is "design" or "kb"');
      const plotFile = this.folderPath(root, path);
      if (!existsSync(plotFile) || !statSync(plotFile).isFile()) throw new Error(`No plot file ${path}`);
      const rel = plotViewPathFor(path);
      const viewFile = this.folderPath(root, rel);
      let next: PlotView;
      if (ops) {
        // Ops on the kept view (D0505, batch 31 f1): an agent's change to a run's plot with no Plot window open.
        if (root !== "kb" && root !== "workspace") throw new Error("ops on a plot file's view: give it by its knowledge base path");
        const data = await this.plotOfKbFile(path, plot ?? 0);
        let kept: PlotView | undefined;
        try {
          kept = existsSync(viewFile) ? checkPlotView(JSON.parse(readFileSync(viewFile, "utf8"))) : undefined;
        } catch {
          kept = undefined;
        }
        const by = client.actor.kind === "human" ? undefined : actorLabel(client.actor);
        const person = client.actor.kind === "human" ? client.actor.id : client.actor.onBehalfOf;
        next = applyPlotOps(viewFor({ ...data, ...(kept ? { view: kept } : {}) }), checkPlotOps(ops), data, by, person);
      } else if (view) next = checkPlotView(view);
      else throw new Error("Give view or ops");
      // Written whole, then renamed over the old one (batch 35 k6): the Plot window, an agent's ops above and the
      // e2e read this file while the next zoom is being kept, and a half-written file read as no view at all.
      const tmp = `${viewFile}.${process.pid}.tmp`;
      try {
        writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
        renameSync(tmp, viewFile);
      } catch (e) {
        rmSync(tmp, { force: true }); // a full disk leaves no temp file in the run folder (batch 35 review)
        throw e;
      }
      return { path: rel, ...(ops ? { view: next } : {}) };
    },
    "web.fetchPdf": ({ url }) => fetchPdf(url),
    // Folders opened in the explorer: read-only, on this machine only (the server listens on localhost).
    "folder.list": ({ dir }, client) => {
      const full = openableDir(dir);
      this.folderAllowed(client.actor, full);
      let files = listFiles(full, 3000);
      const who = this.gate?.signIn && this.workspace ? this.standing(client)?.person : undefined;
      if (who !== undefined) {
        // The knowledge base, or a folder it is in, opened as a folder of the disk.
        const theirs = chatFilesOf(this.workspace!, this.named(client, who)), kb = realpathSync(this.workspace!), from = realpathSync(full);
        files = files.filter((f) => {
          const at = join(from, f.path);
          return !isInside(at, kb) || !theirs(relKey(kb, at));
        });
      }
      return { dir: full, files, truncated: files.length >= 3000 };
    },
    "folder.read": ({ dir, path }, client) => {
      this.folderAllowed(client.actor, openableDir(dir));
      const full = insideDir(openableDir(dir), path);
      if (statSync(full).size > 30 * 1024 * 1024) throw new Error("File too large to show");
      return { text: readFileSync(full, "utf8") };
    },
    "folder.readBytes": ({ dir, path }, client) => {
      this.folderAllowed(client.actor, openableDir(dir));
      const full = insideDir(openableDir(dir), path);
      if (statSync(full).size > 100 * 1024 * 1024) throw new Error("File too large to open");
      return { base64: readFileSync(full).toString("base64") };
    },
    "folder.browse": ({ dir }, client) => {
      const full = openableDir(dir ?? homedir());
      this.folderAllowed(client.actor, full);
      const dirs = readdirSync(full, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort((a, b) => a.localeCompare(b));
      const parent = dirname(full);
      return { dir: full, ...(parent !== full ? { parent } : {}), dirs };
    },
    // Local server: opens the person's own file manager on this machine.
    "files.reveal": ({ root, path }) => {
      let target = this.folderPath(root, path ?? "");
      if (kbRootOf(root) === "kb") mkdirSync(target, { recursive: true });
      if (existsSync(target) && !statSync(target).isDirectory()) target = dirname(target);
      const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
      spawn(cmd, [target], { detached: true, stdio: "ignore", env: withoutKbEnv(process.env) }).on("error", () => undefined).unref();
      return { opened: target };
    },
    // Items → Outputs (batch 14 item 26, D0338): a fab folder read back for its view; a KiCad project opened in KiCad.
    "files.fabView": ({ path }) => {
      const dir = this.folderPath("design", path);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`No folder ${path} in the cell`);
      return fabView(dir, path);
    },
    "files.openInKicad": ({ path }) => {
      let target = this.folderPath("design", path);
      if (!existsSync(target)) throw new Error(`No ${path} in the cell`);
      const pro = statSync(target).isDirectory() ? readdirSync(target).find((n) => n.endsWith(".kicad_pro")) : target.endsWith(".kicad_pro") ? basename(target) : undefined;
      if (statSync(target).isFile()) target = dirname(target);
      const kicad = pro ? kicadApp() : undefined;
      if (kicad && pro) {
        spawn(kicad, [join(target, pro)], { detached: true, stdio: "ignore", env: withoutKbEnv(process.env) }).on("error", () => undefined).unref();
        return { opened: join(target, pro), with: "kicad" as const };
      }
      const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
      spawn(cmd, [target], { detached: true, stdio: "ignore", env: withoutKbEnv(process.env) }).on("error", () => undefined).unref();
      return { opened: target, with: "folder" as const };
    },
    "cell.open": async ({ id: called }, client) => {
      this.keepIds(); // one engine for one folder: a cell open under a name it no longer has is found
      const index = this.cellsNow(); // read once for everything up to the first wait
      let id = this.idNow(called, index);
      // An old link's folder name, when one cell has it: only opening may go by that (Qixi Q0084).
      const link = id === called && !this.opened.has(id) && this.workspace && isKb(this.workspace) ? cellOfOldLink(this.workspace, called, index) : undefined;
      if (link) id = cellIdOfEntry(link, index);
      const opened = () => {
        const saveProblem = this.saveNote(this.opened.get(id));
        return { designId: id, ...(link?.guess ? { guess: true as const } : {}), ...(saveProblem ? { saveProblem } : {}), ...this.shownTo(client, id) };
      };
      // On a connection that follows a window, the window opens it (and everyone following it, D0189).
      const target = this.openerOf(client);
      const before = new Map([...this.clients.values()].map((c) => [c.id, this.designIdOf(c)]));
      const switchTo = (od: OpenDesign) => {
        // A connection that only followed until now is told too: it is on this design for itself now.
        if (target.designId !== id) before.set(target.id, undefined);
        target.designId = id;
        // Nor is it the cell its person had last: their other programs would be there with no window open.
        if (!target.scoped && !target.room && !this.oneOfSeveral(target)) {
          target.active = Date.now();
          this.recent = id;
          const person = this.personAmongOthers(target);
          this.recentOf = person;
          // The owner's too, at their own computer: their agent keeps it once somebody else has a cell open.
          const who = person ?? target.actor?.id;
          if (who && target.actor?.kind !== "agent") this.lastOf.set(who, id);
          else if (person) this.lastOf.set(person, id);
        }
        // A chat the window carries over to this design is remembered here now, not only when it's next read (D0447
        // review fix 5: the page may read its chat before the switch reaches the server).
        if (this.chatCurrent.has(target.id)) this.currentChat(target);
        // Its own presence was about the design it left.
        const had = this.presence.delete(target.id);
        this.announce(before);
        if (had) this.sendPresence([...before.values(), id]);
        this.release();
        this.syncHere();
        return od;
      };
      const have = this.opened.get(id);
      if (have) {
        switchTo(have);
        return opened();
      }
      // One scan of the knowledge base for the whole open (batch 41 z1; it was one per lookup).
      const ws = scanWorkspace(this.workspace, index);
      const d = this.allDesigns(ws, index).find((x) => x.id === id);
      if (!d) throw new Error(`No design ${id}`);
      const sources = new Map<string, string>();
      // Saved before? Continue from there (knowledge, walkthroughs, edits): the KiCad files aren't needed,
      // so a deleted or broken original can't stop it opening (D0058). Otherwise start from the KiCad files.
      // Its whiteboards as read now are the ones this design has seen (Q0031: a save never removes one Niulang added).
      const from = this.workspace && isKb(this.workspace) ? resolveCell(this.workspace, id, index)?.dir : undefined;
      const { files: saved, onDisk } = this.workspace ? this.readCell(designDir(this.workspace, id, ws, index), from && join(this.workspace, from)) : { files: undefined, onDisk: undefined };
      const project = d.own || d.copyOnly || saved
        ? undefined
        : await importKicadSchematic(d.root, async (f) => {
            const text = readDesignFile(d, f);
            sources.set(f, text);
            return text;
          });
      // The original's text, only to show it under "KiCad original" (skipped if it's gone or unlinked).
      if (saved && this.linked(d, ws)) {
        for (const f of savedSheetFiles(saved)) {
          try {
            sources.set(f, readDesignFile(d, f));
          } catch {
            /* missing or unreadable: fine, the saved copy is what opens */
          }
        }
      }
      // Another connection may have opened it while this one read the files: join that one.
      const raced = this.opened.get(id);
      if (raced) {
        switchTo(raced);
        return opened();
      }
      let engine: Engine, savedHistory: HistoryBatch[];
      if (saved) {
        ({ engine, savedHistory } = this.engineOf(saved, this.workspace ? designDir(this.workspace, id, ws, index) : undefined));
      } else {
        if (!project) throw new Error(`The saved copy of ${id} is missing`);
        engine = Engine.fromImport(project, client.actor, host, `${d.source ?? d.id}/${d.root}`);
        savedHistory = [];
      }
      // A KiCad file was waited for: the cells are looked at again.
      const home = this.workspace && isKb(this.workspace) ? resolveCell(this.workspace, id, saved ? index : undefined)?.dir : undefined;
      const od: OpenDesign = { design: d, ...(home ? { cellDir: home } : {}), engine, sources, savedHistory, selections: new Selections(), moves: { schematic: new LastMoves(), layout: new LastMoves() } };
      this.follow(od);
      this.opened.set(id, od);
      if (home) od.onDisk = onDisk;
      this.look(od);
      designLoads.count++;
      switchTo(od);
      // The board is imported (or found in the cache) in the background now, so the first Board view doesn't wait for it (D0205).
      try {
        this.warmBoard();
      } catch {
        /* no board files: nothing to warm */
      }
      // circuit.cir as soon as the design is open (D0140), in a design that has its folder; best effort. Right after
      // this call (batch 41 z1), not inside it: the netlist and the SPICE deck held the reply and the page's state.get
      // sent right behind it (0.55 server CPU-s for video).
      setImmediate(() => {
        if (this.opened.get(od.design.id) !== od) return;
        try {
          void this.as({ pinned: od }, () => this.handlers["sim.circuit"]({}, {} as never));
        } catch {
          /* written again on the next save or run */
        }
      });
      return opened();
    },
    // zhinu/v3 connections get the project without its sheets' KiCad text (D0204); v1/v2 the full one.
    "state.get": ({ shareLibSymbols: share, why }, client) => {
      if (why === true && client.nowhere !== undefined) throw new Error(client.nowhere);
      if (!this.engine || !this.design) return null;
      // Library symbols once instead of per sheet, for a page that asks (batch-6 B; cached per state).
      const s = share ? shareLibSymbols(this.engine.state) : undefined;
      const project = s?.project ?? this.engine.state;
      const saveProblem = this.saveNote(this.od);
      return { designId: this.design.id, ...(saveProblem ? { saveProblem } : {}), project: client.lean ? leanProject(project) : project, seq: this.engine.log.length, opening: openingOf(this.engine), ...(client.lean ? { lean: true } : {}), ...(s ? { libSymbols: s.libSymbols } : {}) };
    },
    "source.get": ({ file }) => {
      const text = this.sources.get(file);
      if (text === undefined) throw new Error(`No source file ${file}`);
      return { text };
    },
    dispatch: ({ commands, why }, client) => {
      // An agent restores only a version History holds, through knowledge.restore (Qixi Q0043, fixK6): sent here,
      // knowledge.node.restore would replace any record with whatever the agent wrote, under the restore's name.
      if (client.actor.kind === "agent" && (Array.isArray(commands) ? commands : [commands]).some((c) => c?.type === "knowledge.node.restore")) {
        throw new Error("knowledge.node.restore isn't sent by agents directly: restore a version from History with knowledge.restore (its history line id)");
      }
      return this.dispatchFrom(client.actor, commands, why);
    },
    // A drawn block diagram becomes the sheet's sketch: read by a vision model when one is set up, else plain code (D0134).
    "sketch.recognize": async ({ path, image, crop }, client) => {
      const e = this.requireEngine();
      const code = sketchFromDrawing(e.state, path, `sketch-${Date.now().toString(36)}`);
      const person = client.actor.kind === "human" ? client.actor.id : (client.actor.onBehalfOf ?? client.actor.id);
      let why = "";
      if (image && crop) {
        try {
          const seen = await this.chat.see(VISION_PROMPT, image, person, undefined, undefined, this.aiOf(client));
          const graph = parseVisionGraph(seen.text);
          if (!graph) throw new Error("its answer wasn't a block graph");
          const drawn = drawnDiagrams(e.state).find((d) => d.path === path);
          const merged = mergeVision(drawn?.diagram ?? { blocks: [], links: [] }, graph, crop, { by: new Map((drawn?.strokes ?? []).map((st) => [st.id, st.by])) });
          if (!merged.shapes.some((x) => x.kind === "block")) throw new Error("it found no blocks");
          const have = sheetSketch(e.state.sketches, path);
          const id = have?.id ?? code?.sketch ?? `sketch-${Date.now().toString(36)}`;
          const name = sheetInstances(e.state).find((i) => i.path === path)?.file ?? path;
          // Recorded as the model's reading (provenance: model and provider), for the person to check.
          this.dispatchFrom(seen.actor, [...(have ? [] : [{ type: "sketch.create", args: { id, name: freeWhiteboardName(e.state.sketches, `Blocks on ${name}`, false), sheet: path } }]), { type: "sketch.shapes.put", args: { sketch: id, shapes: merged.shapes } }] as never, "read the drawn block diagram (vision model)");
          const blocks = merged.shapes.filter((x) => x.kind === "block").length, links = merged.shapes.length - blocks;
          return { sketch: id, via: "vision" as const, blocks, links, notes: merged.notes, message: `Read by ${seen.actor.kind === "agent" ? seen.actor.model : "the model"}, checked by plain code.` };
        } catch (err) {
          why = `Vision model not used (${withoutAsk((err as Error).message)}); `;
        }
      }
      if (!code) throw new Error(`${why}no drawn block diagram on ${path}: draw rectangles with words in them and arrows between`);
      this.dispatchFrom(client.actor, code.commands as never, "made blocks from the drawn diagram (plain code)");
      return { sketch: code.sketch, via: "code" as const, blocks: code.diagram.blocks.length, links: code.diagram.links.length, notes: [], message: `${why}read by plain code.` };
    },
    // An old paper or scanned schematic → a checked proposal (D0144): the image model reads, plain code builds and checks.
    "image.schematic": async ({ id, image }, client) => {
      const e = this.requireEngine();
      const person = personOf(client.actor);
      const img = image ?? (id ? sentTo(this.chat.image(id), person)?.image : undefined);
      if (!img) throw new Error(id ? `No recent image ${id} (images sent in the chat are kept until the server restarts)` : "Give an image, or the id of one sent in the chat");
      const ai = this.aiOf(client), route = this.chat.imagesRoute(ai);
      if (route.via === "none") throw new Error("Reading a schematic from an image needs an image model (Model settings → Images); plain code can't read drawings");
      if (route.host && !this.picturesOk(this.named(client, person), route.host, ai)) throw consentNeeded("images", route.host, route.label);
      if (!this.libraries.available) throw new Error(`KiCad's symbol libraries aren't here, so parts can't be placed from them. Zhinü's generic parts and your own libraries work without them. ${kicadLibrariesHowTo("symbol")}`);
      const lib = (libId: string) => {
        try {
          return this.libraries.get(libId);
        } catch {
          return undefined;
        }
      };
      const seen = await this.chat.see(READING_PROMPT, img, person, 180_000, "You read electronic schematics and answer with JSON only.", ai);
      const reading = parseReading(seen.text);
      if (!reading) throw new Error(`The image model's answer wasn't a schematic reading: ${seen.text.slice(0, 200)}`);
      const taken = new Set(Object.values(e.state.sheets).flatMap((d) => d.symbols.flatMap((x) => x.annotations.map((a) => a.reference))));
      const plan = planReading(reading, lib, taken, { box: boxSymbol });
      if (!plan.parts) return { parts: 0, nets: 0, unsure: plan.unsure, problems: plan.problems, text: `Nothing could be built from the image. ${plan.problems.join("; ")}` };
      const file = e.state.rootFile;
      const below = Math.max(0, ...Object.values(e.state.sheets[file]?.symbols ?? []).map((x) => x.at.y)) + 40;
      // Spread over a page (item 23): parts go where the drawing has them, scaled into this area.
      const side = Math.ceil(Math.sqrt(plan.parts + plan.sheets.length * 4));
      const w = Math.min(380, Math.max(160, side * 45));
      const area = { x: 20, y: below, w, h: Math.round(w * 0.68) };
      const ercBefore = runErc(e.state).length;
      const out = buildReading(plan, e.state, file, area, lib, { id: `paper-${Date.now().toString(36)}`, newId: () => randomUUID() });
      // The model's reading, built by plain code, as a proposal for the person (provenance: the image model).
      if (out.commands.length) this.dispatchFrom(seen.actor, out.commands as never, `read a schematic from an image (${plan.parts} parts, checked by plain code)`, "Schematic read from an image");
      const ercAfter = runErc(this.requireEngine().state);
      const newErc = ercAfter.length - ercBefore;
      const problems = [...plan.problems, ...(newErc > 0 ? [`${newErc} new electrical-rule finding${newErc === 1 ? "" : "s"} (check_cell lists them)`] : [])];
      const unsure = [...plan.unsure, ...out.warnings];
      const text = [`Read by ${seen.actor.kind === "agent" ? seen.actor.model : "the image model"}, built and checked by plain code, shown as a proposal (nothing is kept until you keep it): ${out.summary}`, ...(unsure.length ? [`Unsure: ${unsure.join("; ")}.`] : []), ...(problems.length ? [`Problems: ${problems.join("; ")}.`] : []), ...(reading.notes?.length ? [`The model noted: ${reading.notes.join("; ")}`] : [])].join("\n");
      return { parts: plan.parts, nets: plan.nets, unsure, problems, text };
    },
    // Porting from a PDF or a picture (batch 32 g11, D0509): the original's pages, the drawing check, the netlist check.
    "port.original": async ({ path, image, page, tile, mapping, sheet, straighten, lines }, client) => {
      if (path && !image) {
        const full = originalPath(path);
        if (statSync(full).isDirectory()) {
          const folder = listOriginals(full);
          return { folder: [...folder], ...(folder.truncated ? { truncated: true } : {}) };
        }
      }
      const paper = this.portPaper(sheet);
      const o = await this.openPortOriginal(path, image, straighten, client);
      try {
        const r = await lookAtOriginal(o, page ?? 1, { ...(tile ? { tile } : {}), paper, ...(mapping ? { mapping } : {}), ...(lines ? { lines } : {}) });
        return { ...r, paper };
      } finally {
        await o.close();
      }
    },
    "port.compare": async ({ path, image, page, sheet, mapping, tolerance, ignore, keepFrame, straighten }, client) => {
      const e = this.requireEngine();
      const inst = sheet ? sheetInstances(e.state).find((i) => i.path === sheet || i.file === sheet) : sheetInstances(e.state)[0];
      if (!inst) throw new Error(`No page ${sheet} in the open cell. Pages: ${sheetInstances(e.state).map((i) => i.file).join(", ")}`);
      const doc = e.state.sheets[inst.file]!;
      const scene = buildScene(e.state, inst.path);
      const names: Record<string, string> = {};
      for (const d of Object.values(e.state.sheets)) {
        for (const x of d.symbols) names[x.uuid] = x.annotations.find((a) => a.path === inst.path)?.reference ?? x.annotations[0]?.reference ?? x.fields["Reference"] ?? "a part";
        for (const l of d.labels) if (l.uuid) names[l.uuid] = `label ${l.text}`;
        for (const b of d.sheets) names[b.uuid] = `sheet box ${b.name}`;
      }
      // Parts from a library (D0512): Zhinü's generic library and KiCad's libraries are scored by pins and box;
      // anything else (a symbol traced for this port, a cell's own symbol) by its ink.
      // A part bound to another library (a person's own "Device", say) isn't stock, whatever its symbol's name (batch 33 review).
      const stockLib = (x: { uuid: string; libId: string }) => {
        const bound = e.state.libraries?.bindings[x.uuid]?.library;
        if (bound !== undefined && bound !== "generic" && bound !== KICAD_LIBRARY) return false;
        const lib = x.libId.split(":")[0] ?? "";
        // KiCad's stock names count with or without KiCad installed (b1, Q0041): the same drawing, the same score.
        return lib === GENERIC_KICAD_LIB || KICAD_STOCK_SYMBOL_LIBRARIES.has(lib) || (/^[\w.+-]+$/.test(lib) && this.libraries.available && existsSync(join(this.libraries.path, `${lib}.kicad_sym`)));
      };
      const library = doc.symbols.filter((x) => stockLib(x)).map((x) => ({ uuid: x.uuid, pins: placedPinsOf(doc, x, x.annotations.find((a) => a.path === inst.path)?.unit ?? x.unit).map((q) => q.at) }));
      // Notes sketched on this page (ported notes, D0512): the text strokes of sketches titled "ported note" that this
      // caller may change (a person: any; an agent: its own and its chat's, D0491). Other ink on the sheet, a person's
      // remarks or another chat's sketch, never hides the original's ink (batch 33 review). A note's box is its words at
      // no more than NOTE_MAX_SIZE high, so a big font can't cover unported regions (FITTED: printed notes are ≤ 5 mm).
      const NOTE_MAX_SIZE = 7.62;
      const caller = client.actor!;
      const chat = this.agentChatOf(caller);
      const sameChat = chat ? (o: Actor) => o.kind === "agent" && this.agentChats.get(o.id) === chat : undefined;
      const notes: { box: { x0: number; y0: number; x1: number; y1: number }; text: string }[] = [];
      for (const ov of Object.values(e.state.overlays)) {
        if (ov.kind !== "ink" || !ov.ink || ov.ink.space.type !== "sheet" || ov.ink.space.path !== inst.path) continue;
        if (!/^\s*ported notes?\b/i.test(ov.label ?? "")) continue;
        if (!mayChangeOverlay(e.state.provenance[ov.uuid]?.createdBy as Actor | undefined, caller, sameChat)) continue;
        for (const st of ov.ink.strokes) {
          if (st.shape !== "text" || !st.text) continue;
          const pts = strokeOutline({ ...st, size: Math.min(st.size ?? 3, NOTE_MAX_SIZE) });
          notes.push({ text: st.text, box: { x0: Math.min(...pts.map((q) => q.x)), y0: Math.min(...pts.map((q) => q.y)), x1: Math.max(...pts.map((q) => q.x)), y1: Math.max(...pts.map((q) => q.y)) } });
        }
      }
      const o = await this.openPortOriginal(path, image, straighten, client);
      try {
        const r = await compareWithOriginal(o, page ?? 1, scene.prims, { paper: doc.paper, ...(mapping ? { mapping } : {}), names, ...(tolerance ? { tolerance } : {}), ...(ignore ? { ignore } : {}), ...(keepFrame ? { keepFrame } : {}), library, notes });
        return { ...r, straightened: o.straightened, sheet: inst.file };
      } finally {
        await o.close();
      }
    },
    "port.netlist": async ({ nets, cell }) => {
      if (!nets === !cell) throw new Error("Give nets (your own second reading: each net's pins as REF.PIN) or cell (another cell's id), not both");
      const ours = toSimpleNets(this.netlist().nets);
      let theirs: { name: string; nodes: string[] }[], against: string;
      if (nets) {
        theirs = nets.map((n, i) => ({ name: n.name ?? `net ${i + 1}`, nodes: n.pins.map((p) => p.trim()) }));
        against = "your reading";
      } else {
        const c = await this.symbolCell(cell);
        if (!c.project) throw new Error(`${cell} has no schematic to compare with`);
        theirs = toSimpleNets(computeNetlist(c.project).nets);
        against = c.label;
      }
      const r = compareConnectivity(theirs, ours);
      const count = (ns: { nodes: string[] }[]) => ({ nets: ns.filter((n) => new Set(n.nodes).size > 1).length, pins: new Set(ns.flatMap((n) => n.nodes)).size });
      const a = count(theirs), b = count(ours);
      return { against, nets: { a: a.nets, b: b.nets }, pins: { a: a.pins, b: b.pins }, ...r };
    },
    // A picture on a whiteboard (D0161): from the chat or the design's folder, kept in the whiteboard like a pasted one (D0142).
    "sketch.image": ({ sketch, image, file, box, at, w, alt }, client) => {
      const e = this.requireEngine();
      const wb = findWhiteboard(e.state.sketches, sketch);
      if (!wb) throw new Error(`No whiteboard "${sketch}". Whiteboards: ${Object.values(e.state.sketches).map((k) => `"${k.name}"`).join(", ") || "none"}`);
      if (!image === !file) throw new Error("Give image (the id of one sent in the chat, e.g. img-3k2f) or file (a picture in the cell's folder), not both");
      let bytes: Buffer, name: string;
      if (image) {
        const sent = sentTo(this.chat.image(image), personOf(client.actor));
        if (!sent) throw new Error(`No recent image ${image} (images sent in the chat are kept until the server restarts)`);
        bytes = Buffer.from(sent.image.data, "base64");
        name = sent.title ?? image;
      } else {
        const full = this.folderPath("design", file!.replace(/^\/+/, ""));
        if (!existsSync(full) || !statSync(full).isFile()) throw new Error(`No file ${file} in the cell's folder`);
        if (statSync(full).size > PICTURE_MAX) throw new Error(`${file} is too big for a whiteboard (${Math.round(PICTURE_MAX / 1e6)} MB at most)`);
        bytes = readFileSync(full);
        name = file!.split("/").pop()!;
      }
      if (bytes.length > PICTURE_MAX) throw new Error(`The picture is too big for a whiteboard (${Math.round(PICTURE_MAX / 1e6)} MB at most)`);
      const size = pictureSize(bytes);
      if (!size) throw new Error(`${name}: not a PNG, JPEG, GIF or WebP picture`);
      // Where: the box asked for, or at/w with the picture's shape; by default 160 mm wide (at most px/4, as a pasted one), right of what's there.
      const width = box?.w ?? w ?? Math.min(160, size.w / 4);
      const corner = box ?? at ?? rightOf(wb.shapes);
      const where = box ?? { x: corner.x, y: corner.y, w: width, h: (width * size.h) / size.w };
      if (!(where.w > 0 && where.h > 0)) throw new Error("The picture's box needs a positive width and height");
      const id = `pic-${randomUUID().slice(0, 8)}`;
      const a = client.actor;
      const by = a.kind === "agent" ? { kind: "agent" as const, id: a.id, model: a.model } : { kind: "human" as const, id: a.id };
      const shape = { id, kind: "image", box: where, src: `data:${size.type};base64,${bytes.toString("base64")}`, alt: (alt?.trim() || name).slice(0, 200), strokes: [], source: "typed", by };
      this.dispatchFrom(a, [{ type: "sketch.shapes.put", args: { sketch: wb.id, shapes: [shape] } }] as never, `a picture (${name}) on whiteboard "${wb.name}"`);
      return { sketch: wb.id, id, box: where, px: { w: size.w, h: size.h } };
    },
    // Expand sketch blocks by plain code (D0133), block by block, always as a proposal: no model needed.
    // One at a time in a cell (batch 47 item 5): it waits between blocks, so a second one would build the same ones again.
    "sketch.expand": async (p, client) => {
      this.requireEngine();
      const cell = this.design?.id ?? "", a = client.actor, now = this.expanding.get(cell);
      if (now) throw new Error(`Nothing built: ${now} is having a whiteboard's blocks built in this cell at the moment. Wait until they are all there, then build what is still missing.`);
      this.expanding.set(cell, a.kind === "human" ? a.id : `${a.model}${a.onBehalfOf ? ` for ${a.onBehalfOf}` : ""}`);
      try {
        // In this cell to the end, also when the caller opens another one meanwhile.
        const o = this.opened.get(cell);
        return await (o ? this.as({ pinned: o }, () => this.expandSketch(p, client)) : this.expandSketch(p, client));
      } finally {
        this.expanding.delete(cell);
        this.release();
      }
    },
    // Your own changes, with a note on what it undid; refused, with why, when someone's later change sits on it (D0362).
    undo: (p, client) => this.undoRedo("undo", client.actor, p?.anyway === true, p?.runs),
    redo: (p, client) => this.undoRedo("redo", client.actor, p?.anyway === true, p?.runs),
    // Remove the cell's schematic (batch 28 e5, D0489): every page cleared and the extra pages gone, one undo step.
    "schematic.remove": ({ why, confirm }, client) => {
      const e = this.requireEngine();
      const p = e.state;
      const docs = Object.values(p.sheets);
      const cmds: { type: string; args: unknown }[] = [];
      let parts = 0;
      for (const doc of docs) {
        for (const o of [...doc.symbols, ...doc.wires, ...doc.labels, ...(doc.buses ?? []), ...(doc.busEntries ?? []), ...doc.sheets]) if (o.uuid) cmds.push({ type: "object.delete", args: { uuid: o.uuid } });
        parts += doc.symbols.filter((x) => (doc.libSymbols[x.libId]?.power ?? "none") === "none").length;
        for (const at of doc.noConnects) cmds.push({ type: "noconnect.toggle", args: { sheet: doc.file, at } });
        for (const at of doc.junctions) cmds.push({ type: "junction.remove", args: { sheet: doc.file, at } });
      }
      // Extra pages go once empty; a page with KiCad text or lines on it (no command removes those) stays.
      const pages = docs.filter((d) => d.pageOf && !(d.notes ?? []).length).sort((a, b) => (b.page ?? 2) - (a.page ?? 2));
      for (const d of pages) cmds.push({ type: "page.remove", args: { file: d.file } });
      const name = p.name || this.design?.id || "this cell";
      if (!cmds.length) return { status: "empty" as const, text: `The schematic of ${name} is empty already.`, parts: 0, pages: 0 };
      const what = `${parts} part${parts === 1 ? "" : "s"}, the wires and labels on ${docs.length} sheet${docs.length === 1 ? "" : "s"}${pages.length ? `, and ${pages.length} extra page${pages.length === 1 ? "" : "s"}` : ""}`;
      if (client.actor.kind === "human" && !confirm) return { status: "confirm" as const, text: `Remove the schematic of ${name}? ${what} go, in one undo step. The layout, the other views, the knowledge and the history stay.`, parts, pages: pages.length };
      this.dispatchFrom(client.actor, cmds as never, why ?? "removed the schematic", "Remove the schematic");
      return { status: "removed" as const, text: `Removed the schematic of ${name}: ${what} (one undo step; Undo brings it back). The layout and the other views stay.`, parts, pages: pages.length };
    },
    "query.netlist": () => {
      const n = this.netlist();
      return { nets: n.nets.map((x) => ({ name: x.name, nodes: x.nodes.map((y) => `${y.ref}.${y.pin}`), power: x.power })), itemNets: [...n.itemNets] };
    },
    "query.undoable": (_p, client) => this.engine?.undoable(client.actor) ?? { undo: false, redo: false },
    "query.resolve": ({ target }) => resolveTarget(this.requireEngine().state, target, this.netlist().nets.map((n) => n.name)),
    "query.trace": ({ from, to, options }) => tracePath(this.netlist().nets, from, to, options) ?? null,
    // Saved history (from earlier sessions) plus what changed since the last save.
    "query.history": () => {
      const e = this.requireEngine();
      const schematic = [...this.savedHistory, ...batchTransactions(e.unsaved, e.state, this.savedHistory.length + 1)];
      // Layout edits, proposals, keeps and drops (D0318): the design's layout/history.jsonl, in time order with the schematic's.
      const layout = this.layoutEd.history().map((h) => ({ batch: h.n, from: h.at, to: h.at, actor: h.actor, area: "layout" as const, changes: [{ text: h.text, ...(h.why || h.quote ? { why: [h.quote ? `"${h.quote}"` : "", h.why ?? ""].filter(Boolean).join(" — ") } : {}) }] }));
      // Its text files and programs changed by hand (D0534).
      const files = textHistory(this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined);
      if (!layout.length && !files.length) return schematic;
      return [...schematic, ...layout, ...files].map((b, i) => ({ b, i })).sort((x, y) => x.b.to.localeCompare(y.b.to) || x.i - y.i).map((x) => x.b);
    },
    // A person's own preferences; an agent works with those of the person it acts for.
    // The explorer's roots (D0139): the workspace's shared list and the person's own.
    "explorer.roots.get": (_p, client) => this.explorerRoots.get(this.workspace, !!this.workspace && isKb(this.workspace), personOf(client.actor)),
    "explorer.roots.set": ({ roots }, client) => this.explorerRoots.setPerson(this.workspace, !!this.workspace && isKb(this.workspace), personOf(client.actor), roots),
    "explorer.roots.setShared": ({ roots }, client) => {
      const r = this.explorerRoots.setShared(this.workspace, !!this.workspace && isKb(this.workspace), personOf(client.actor), roots);
      // Shared roots are the workspace's: every window's explorer reads them again.
      if (this.design) this.broadcast("files", { designId: this.design.id });
      return r;
    },
    // An agent acting for no person (a bridge with no name to give, batch 40 q3) reads the defaults, as the sim and
    // Python reads below do; writing preferences still needs a person (prefs.set refuses through personOf).
    "prefs.get": (_p, client) => client.room ? roomPrefs(this.prefs.cells(personOf(client.actor))) : (client.actor.kind === "agent" && !client.actor.onBehalfOf ? this.prefs.defaults() : this.prefs.cells(personOf(client.actor))),
    "prefs.set": ({ prefs }, client) => {
      // Claude Code's mode is the person's to choose, not an agent's (Qixi Q0015 review fix 3).
      if (prefs?.claudeCodeMode !== undefined && client.actor.kind !== "human") throw new Error("Only the person changes Claude Code's mode (Settings → Agents)");
      // Which Python runs computed traces and how agents' scripts are contained is the person's to choose (D0503 review fix 3).
      if (prefs?.python !== undefined && client.actor.kind !== "human") throw new Error("Only the person changes Settings → Python (which Python runs computed traces and how agents' scripts are contained)");
      if (prefs?.agentLibraries !== undefined && client.actor.kind !== "human") throw new Error("Only the person changes whether agents ask before they add an Arduino library (Settings → Agents)");
      return this.setPrefs(personOf(client.actor), prefs);
    },
    "voice.status": (_p, client) => {
      if (!this.isOwner(client.id)) return this.voice.statusForOthers(); // on many pages at once: the model waits for the first to speak
      this.voice.warm(); // someone may talk soon: load the model now
      return this.voice.status((host) => this.consent.allowed(this.named(client), "voice", host));
    },
    "voice.configure": ({ settings, key }, client) => {
      this.voice.configure(settings, key, host.now());
      return this.voice.status((h) => this.consent.allowed(this.named(client), "voice", h));
    },
    // Audio leaves the computer only after the person said yes for that host (D0145).
    "voice.transcribe": ({ audio, mime, words }, client) => {
      const r = this.voice.route();
      // Everybody's, while it is written down here (Qixi Q0520); a service costs its owner money.
      if (!this.isOwner(client.id)) {
        if (client.actor.kind !== "human") throw new Error("Only a person speaks here");
        if (r.where !== "local" || this.voice.settings().engine !== "local") throw new Error("Speech isn't set up for you on this Qixi");
      }
      if (r.host && !this.consent.allowed(this.named(client), "voice", r.host)) throw consentNeeded("voice", r.host, r.label);
      return this.voice.transcribe(audio, mime, words === true, personOf(client.actor), this.isOwner(client.id));
    },
    "cloud.consent": ({ what, host: to }, client) => {
      if (client.actor.kind !== "human") throw new Error("Only the person can agree to send their own images or voice off this computer");
      if (what !== "images" && what !== "voice") throw new Error(`Nothing to agree to for "${String(what)}"`);
      const ai = this.isOwner(client.id) ? undefined : this.chat.routeOf(client.id);
      if (!this.isOwner(client.id) && (what !== "images" || !ai || this.chat.imagesRoute(ai).host !== to)) throw new Error("There is nothing to agree to: the AI you use now doesn't send pictures there");
      this.consent.allow(this.named(client), what, String(to).slice(0, 200), host.now());
      this.map.changed();
      return null;
    },
    // KiCad's libraries, and the open design's project library of symbols kept from datasheets (D0135).
    "library.search": async ({ query, limit }) => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      // The open cell's, before the wait: another may be open after it.
      const mine = this.projectLib().hits.filter((h) => words.length && words.every((w) => `${h.libId} ${h.description} ${h.keywords}`.toLowerCase().includes(w)));
      if (this.libraries.available) await this.libraries.ready();
      return { available: this.libraries.available || mine.length > 0, hits: [...mine, ...this.libraries.search(query, Math.min(limit ?? 50, 200))].slice(0, Math.min(limit ?? 50, 200)) };
    },
    "library.get": ({ libId }) => (libId.startsWith(`${DATASHEET_LIB}:`) ? this.projectLib().get(libId.slice(DATASHEET_LIB.length + 1)) : undefined) ?? this.libraries.get(libId),
    // Zhinü's part libraries and the design's library stack (D0206, D0207); stack and bindings change by dispatch.
    ...partLibraryHandlers({
      libraries: this.partLibraries,
      project: () => this.engine?.state,
      now: () => host.now(),
      dispatch: (commands, why, client) => this.dispatchFrom(client.actor, commands as never, why),
      proposes: (a) => a.kind === "agent" && this.agentEdits(a) === "propose",
      part: (key) => this.parts.get(key),
      kicadSymbol: (libId) => {
        try {
          return this.libraries.get(libId).symbol;
        } catch {
          return undefined;
        }
      },
      changed: (library) => this.broadcast("libraries", { library }),
      kicadInstalled: () => {
        const l = this.libraries;
        return l.available ? { path: l.path, shipped: l.shipped, get hits() { return l.all(); } } : undefined;
      },
      kicadReady: () => (this.libraries.available ? this.libraries.ready() : true),
      kicadEntry: (libId) => {
        try {
          return this.libraries.get(libId);
        } catch {
          return undefined;
        }
      },
      personStyle: (actor) => {
        try {
          return this.prefs.get(personOf(actor)).symbolStyle;
        } catch {
          return undefined;
        }
      },
    }),
    ...sharedLibraryHandlers(this.sharedLibrary),
    // Bind a placed part to a real library cell (D0214); an agent's bind is a proposal in Manual mode (dispatchFrom, D0380).
    ...partBindHandlers({
      libraries: this.partLibraries,
      project: () => this.engine?.state,
      proposes: (a) => a.kind === "agent" && this.agentEdits(a) === "propose",
      dispatch: (commands, why, client) => this.dispatchFrom(client.actor, commands as never, why),
    }),
    // KiCad's footprint libraries: the chooser and the pad ↔ pin check (D0176–D0178).
    "footprint.search": async ({ query, pinCount, filters, library, limit, shapes }) => {
      const opts = { ...(pinCount !== undefined ? { pinCount } : {}), ...(filters ? { filters } : {}), ...(library ? { library } : {}) };
      const n = Math.min(limit ?? 100, shapes ? 100 : 500);
      // The design's own (D0556) come first, whatever the symbol's filters say: they were made for its parts.
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const mine = library && library !== PART_FOOTPRINT_LIB ? [] : Object.entries(this.engine?.state.libraries?.footprints ?? {})
        .map(([libId, f]) => ({ libId, description: f.description, tags: f.tags, padCount: new Set(f.pads.map((x) => x.number)).size }))
        .filter((h) => (pinCount === undefined || h.padCount === pinCount) && words.every((w) => `${h.libId} ${h.description}`.toLowerCase().includes(w)));
      if (!this.footprints.available) return { available: mine.length > 0, hits: mine.slice(0, n), total: mine.length };
      const found = await this.footprints.find(query, { ...opts, limit: n });
      const hits = [...mine, ...found.hits].slice(0, n), total = mine.length + found.total;
      // Shape summaries (D0307): each hit's footprint read once (the agent asks for a few at a time).
      const shaped = shapes ? hits.map((h) => {
        const fp = this.footprintOf(h.libId);
        return fp ? { ...h, shape: shapeSummary(footprintShape(fp, h.libId)) } : h;
      }) : hits;
      return { available: true, hits: shaped, total };
    },
    "footprint.libraries": () => ({ available: this.footprints.available, libraries: this.footprints.available ? this.footprints.libraries() : [] }),
    "footprint.get": ({ libId, ref }) => {
      const footprint = this.footprintOf(libId);
      if (!footprint && isPartFootprint(libId)) throw new Error(`No footprint ${libId} here: it came with a library part, and neither this cell nor a library here has it. Place the part from its library again, or choose another footprint`);
      if (!footprint) throw new Error(this.footprints.available ? `No footprint ${libId} in KiCad's footprint libraries` : `KiCad's footprint libraries aren't here. ${kicadLibrariesHowTo("footprint")}`);
      if (!ref || !this.engine) return { footprint };
      return { footprint, issues: compareFootprintPads(partSymbol(this.engine.state, ref), libId, { padNumbers: footprintPadNumbers(footprint.pads) }) };
    },
    "footprint.model": async ({ path, mesh, value }) => {
      const ws = this.workspace, r0 = this.modelFiles.resolve(path, this.modelsHost.roots());
      if (!r0.found) {
        // KiCad's file isn't here: a common part is drawn from its footprint (0550).
        const drawn = r0.fetchable && drawnModel(r0.fetchable, (id) => this.footprintOf(id), value);
        if (!drawn) return r0;
        const m = mesh ? await ensureStepMesh(drawn.file).catch(() => undefined) : undefined;
        return { found: true as const, file: drawn.file, drawn: true as const, fetchable: r0.fetchable!, ...(m ? { mesh: readFileSync(m.file).toString("base64") } : { base64: Buffer.from(drawn.step).toString("base64") }) };
      }
      // A model recorded in the workspace (D0425): its record's line for the view's note.
      const rec = recordForFile(ws, r0.file, { path, bytes: Buffer.from(r0.base64, "base64") });
      // Its mesh instead of the STEP (batch 41 m1): made once in the mesh thread, beside it in the workspace or in the cache.
      const m = mesh && isStepFile(r0.file) ? await ensureStepMesh(r0.file, ws ? { kbRoot: ws } : {}).catch(() => undefined) : undefined;
      const { base64, ...rest } = r0;
      // One that Qixi's own generators drew (0550), when no record says so: a library's own shape.
      const made = !rec && /'zhinu-[a-z-]+ v\d+ for /.test(Buffer.from(base64.slice(0, 2732), "base64").toString("latin1"));
      const r = { ...rest, ...(m ? { mesh: readFileSync(m.file).toString("base64") } : { base64 }), ...(made ? { drawn: true as const } : {}) };
      return rec ? { ...r, record: { id: rec.record.id, footprint: rec.footprint, line: modelRecordLine(rec.record), level: rec.record.provenance.verification.level } } : r;
    },
    // 3D model records (D0425–D0428): packages/server/src/model-records.ts.
    ...modelRecordHandlers(this.modelsHost),
    "footprint.check": ({ refs }) => {
      this.footprints.warm(); // a part's card asks this first: the chooser's search is then quick
      return { available: this.footprints.available, parts: checkFootprints(this.requireEngine().state, this.footprints.available ? this.footprints.lookup() : undefined, refs) };
    },
    // Datasheets (D0135): readings per part number in the workspace, symbol proposals in the design's folder.
    // Zhinü's own layout editor (D0260, D0261).
    ...layoutEditHandlers(this.layoutEd),
    "layout.edit": ({ ops, why, force }, client) => {
      const od = this.od, was = this.layoutEd.layout();
      const r = this.layoutEd.edit(ops, client.actor, why, force);
      const now = this.layoutEd.layout();
      if (od && was && now) this.partsMoved(od, "layout", client.actor, movedInstances(topCell(was).instances, topCell(now).instances).map((name) => ({ key: name, ref: name })));
      return r;
    },
    // The shared Open… dialog's places and folder listings (batch 31 f4 / f7, Q0017): packages/server/src/open-dialog-host.ts.
    ...openDialogHandlers({ kb: () => (this.workspace && isKb(this.workspace) ? this.workspace : undefined) }),
    // Deleting files, folders and boards, to the trash with the link report first (D0327): packages/server/src/delete-host.ts.
    ...deleteHandlers({
      workspace: () => this.workspace,
      design: () => (this.design ? { id: this.design.id, ...(this.workspace && designDir(this.workspace, this.design.id) ? { dir: designDir(this.workspace, this.design.id)! } : {}) } : undefined),
      openDesigns: () => (this.workspace ? [...this.opened.values()].flatMap((od) => {
        const dir = designDir(this.workspace!, od.design.id);
        return dir ? [{ id: od.design.id, dir }] : [];
      }) : []),
      flush: () => this.flush(),
      kb: async () => (this.workspace && isKb(this.workspace) ? openZhinuKb(this.workspace) : undefined),
      close: (id) => {
        const od = this.opened.get(id);
        if (!od) return;
        clearTimeout(od.saveTimer);
        od.engine.markSaved(); // its folder is in the trash: nothing may write it back
        this.opened.delete(id);
        if (this.recent === id) this.recent = undefined;
        this.layoutEd.forget(id);
      },
      forgetBoard: (id) => {
        this.layoutEd.forget(id);
        const od = this.opened.get(id);
        if (od) od.boardCache = od.boardLoading = od.fillsLoading = undefined;
      },
      removeBoard: (actor, moveFiles) => {
        const r = this.layoutEd.remove(actor, () => moveFiles()?.id);
        this.boardCache = undefined;
        return { text: r.text };
      },
      direct: (a) => this.agentEdits(a) === "direct",
      changed: (e) => {
        this.broadcast("deleted", e);
        this.broadcast("kbChanged", { paths: e.paths, items: e.restored ? { created: e.paths, removed: [] } : { created: [], removed: e.paths } });
        for (const id of new Set([...this.opened.keys()])) this.toDesign(id, "files", { designId: id });
      },
      proposalsChanged: (pending) => this.broadcast("deleteProposals", { pending }),
      now: () => new Date().toISOString(),
      erases: () => !!this.gate?.isPrivate(),
    }),
    // Copying a project to and from another Qixi as one file (Q0063): packages/server/src/project-copy/.
    ...projectCopyHandlers({
      ...this.copying,
      person: (c) => {
        const person = this.standing(c as Client)?.person;
        return person === undefined ? "" : (this.named(c as Client, person).id ?? person);
      },
      named: (c) => this.named(c as Client, this.standing(c as Client)?.person ?? ""),
      signIn: () => !!this.gate?.signIn,
      owner: (c) => this.standing(c as Client)?.level === "owner",
      wrote: (c, bytes) => {
        const person = this.limited(c as Client);
        if (person !== undefined) this.limits!.wrote(person, bytes);
      },
      now: () => new Date().toISOString(),
    }),
    // A cell's table and moving cells (Qixi Q0007): packages/server/src/cell-table-host.ts.
    ...cellTableHandlers({
      workspace: () => this.workspace,
      openDesignDir: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
      openId: () => this.design?.id,
      state: () => this.engine?.state,
      flush: () => this.flush(),
      moved: (from, to) => this.cellMoved(from, to),
      changed: (paths) => {
        this.broadcast("kbChanged", { paths, items: { created: [], removed: [] } });
        for (const id of new Set([...this.opened.keys()])) this.toDesign(id, "files", { designId: id });
      },
    }),
    // The whole BOM and its buying file (Qixi Q0115): packages/server/src/whole-bom-host.ts.
    ...wholeBomHandlers({
      workspace: () => this.workspace,
      openCell: () => {
        const d = this.design, e = this.engine, dir = d && this.bomCellDir(d.id);
        return d && e ? { ...(dir ? { dir } : {}), id: d.id, state: e.state, board: !!this.boardWhere() } : undefined;
      },
      live: () => new Map([...this.opened].flatMap(([id, o]) => ((dir) => (dir ? [[dir, o.engine.state] as const] : []))(this.bomCellDir(id)))),
      libraries: () => this.partLibraries,
      changed: (cell, plan) => this.broadcast("buying", { cell, plan }),
      linesChanged: (path) => {
        this.broadcast("kbChanged", { paths: [path], items: { created: [], removed: [] } });
        for (const id of [...this.opened.keys()]) this.toDesign(id, "files", { designId: id });
      },
    }),
    // Kept layout measurements (e11, D0495): packages/server/src/layout-measure.ts; not edits, allowed in view only.
    ...layoutMeasureHandlers({
      folder: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
      layout: () => this.layoutEd.layout(),
      changed: (by) => this.design && this.toDesign(this.design.id, "layoutMeasure", { designId: this.design.id, by }),
    }),
    // Copper pours (D0286, D0287): packages/server/src/pour-host.ts.
    ...pourHandlers(this.layoutEd, () => this.drcEnv(), () => this.jobs),
    ...touchupHandlers(this.layoutEd, () => this.drcEnv(), () => this.jobs),
    // Routing (D0281–D0285): packages/server/src/route-host.ts; the router is @zhinu/board's.
    ...routeHandlers({ layout: this.layoutEd, env: () => this.drcEnv(), jobs: () => this.jobs, folder: () => (this.workspace && this.design ? this.folderFor(this.design) : undefined) }),
    // Technology files (D0410–D0413): packages/server/src/technology-host.ts.
    ...technologyHandlers({ workspace: () => this.workspace, direct: (a) => this.agentEdits(a) === "direct", changed: () => {} }),
    ...datasheetHandlers({
      workspace: () => this.workspace,
      folderIfAny: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
      designFolder: () => (this.workspace && this.design ? this.folderFor(this.design) : undefined),
      readFile: (fileId, actor) => {
        const folder = fileId.match(/^folder:([^:]+):(.+)$/);
        if (folder && actor) this.folderAllowed(actor, openableDir(decodeURIComponent(folder[1]!)));
        const full = folder ? insideDir(openableDir(decodeURIComponent(folder[1]!)), folder[2]!) : (() => {
          const m = fileId.match(/^disk:(design|source|workspace):(.+)$/);
          if (!m) throw new Error(`Can't read ${fileId} here: open the PDF from the cell's folder, an opened folder or a URL, or send its bytes`);
          return this.folderPath(m[1] as "design" | "source" | "workspace", m[2]!);
        })();
        if (statSync(full).size > 100 * 1024 * 1024) throw new Error("File too large to read");
        return new Uint8Array(readFileSync(full));
      },
      fetchPdf: (url) => fetchPdf(url),
      changed: (mpn) => this.broadcast("datasheets", { ...(mpn ? { mpn } : {}), at: new Date().toISOString() }),
      policyChanged: () => this.broadcast("partsPolicy", { at: new Date().toISOString() }),
      libraries: () => this.partLibraries,
      librariesChanged: (library) => this.broadcast("libraries", { library }),
    }),
    // Only to the person the agent acts for (all people if it doesn't say), never to other agents.
    // The board's JSON text goes out as it is (D0205).
    // `fills: false`: without the zone fills, which then come from board.fills (batch-6 B); else the whole board.
    "layout.file": async ({ fills }) => new RawJson((await (fills === false ? this.designBoardText() : this.fullBoardText())) ?? "null") as never,
    "layout.fills": async () => {
      const d = this.design;
      const fills = await this.designFillsText();
      return (fills === null || !d || this.design !== d ? null : new RawJson(`{"designId":${JSON.stringify(d.id)},"zones":${fills}}`)) as never;
    },
    "layout.step": async ({ mesh } = {}) => {
      const where = this.boardWhere();
      if (!where) return null;
      // Its mesh instead of the STEP (batch 41 m1), as footprint.model.
      const f = mesh ? boardStepFile(where) : null;
      const m = f ? await ensureStepMesh(f.file, this.workspace ? { kbRoot: this.workspace } : {}).catch(() => undefined) : undefined;
      return m && f ? { name: f.name, mesh: readFileSync(m.file).toString("base64") } : readStep(where);
    },
    "layout.attach": async ({ files }) => {
      const d = this.design;
      if (!d || !this.workspace) throw new Error("Open a cell first; its layout is kept with it");
      attachBoard(this.folderFor(d), files);
      this.boardCache = undefined;
      this.toDesign(d.id, "board", { designId: d.id });
      return new RawJson((await this.fullBoardText()) ?? "null") as never;
    },
    "view.show": ({ anchor, sections: asked, board, wiki: wikiAsked }, client) => {
      // zhinu/v5 (Qixi Q0047): only Fields and Pins on the card; an old knowledge / groups / history section asks for the wiki.
      const { sections, wiki } = viewShowSections(asked, wikiAsked);
      let delivered = 0;
      for (const c of this.windowsFor(client)) {
        this.send(c, { event: "view", data: { anchor, sections, by: client.actor, ...(board ? { board } : {}), ...(wiki ? { wiki } : {}) } });
        delivered++;
      }
      return { delivered };
    },
    "view.play": ({ walkthrough, step }, client) => {
      const from = walkthrough === GUIDE_ID && this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined;
      const w = from ? GUIDES[exampleOf(from) ?? ""] : walkthrough === REAL_ID ? { steps: makeReal({ parts: { count: 0, none: [], lost: [] }, inCase: [] }) } : this.requireEngine().state.walkthroughs[walkthrough];
      if (!w) throw new Error(`No walkthrough ${walkthrough} in this cell`);
      const at = clampStep(w.steps.length, step);
      const c = this.windowFor(client);
      if (!c) return { delivered: 0 };
      this.send(c, { event: "play", data: { walkthrough, step: at, by: client.actor, ...(this.design ? { cell: this.design.id } : {}) } });
      return { delivered: 1 };
    },
    // Step cards (e9, D0493): steps-host.ts says where each mark goes; each open cell draws its own (step.show).
    "steps.get": ({ walkthrough, cell }, client) => {
      const id = cell ?? this.designIdOf(client);
      const od = id ? this.opened.get(id) : undefined;
      if (!id || !od) throw new Error(id ? `Open ${id} to see its steps` : "No cell is open");
      const w = od.engine.state.walkthroughs[walkthrough];
      if (!w) throw new Error(`No steps ${walkthrough} in ${id} (removed?)`);
      return { cell: id, walkthrough: w };
    },
    "steps.resolve": async ({ targets }, client) => {
      const here = this.designIdOf(client);
      const ends: Methods["steps.resolve"]["result"]["ends"] = [];
      for (const target of targets) {
        try {
          const m = /^(.+)\/([^/]+)$/.exec(target.trim());
          const named = m && !this.opened.has(target.trim()) ? m[1]! : undefined;
          const id = named ? [this.idNow(named), named].find((k) => this.opened.has(k)) ?? [...this.opened.keys()].find((k) => k.endsWith(`/${named}`) || this.opened.get(k)!.design.label === named) : here;
          if (!id) throw new Error(named ? `${named} isn't open in Zhinü (open a window on it, or name a pin of ${here ?? "the open cell"})` : "No cell is open");
          const od = this.opened.get(id)!;
          const t = named ? m![2]! : target.trim();
          const end = await this.as({ pinned: od }, async () => {
            const r = this.handlers["query.resolve"]({ target: t }, client as never) as { anchors: Anchor[] };
            let a = r.anchors[0]!;
            const project = od.engine.state;
            const docOf = (sid: string) => Object.entries(project.sheets).find(([, d]) => d.symbols.some((x) => x.uuid === sid));
            // A one-pin part (a test point) is its pin.
            if (a.type === "symbol") {
              const one = a;
              const [, d] = docOf(one.id) ?? [];
              const sym = d?.symbols.find((x) => x.uuid === one.id);
              const pins = sym ? d!.libSymbols[sym.libId]?.pins ?? [] : [];
              if (pins.length === 1) a = { type: "pin", id: one.id, pin: pins[0]!.number, ...(one.path ? { path: one.path } : {}) };
            }
            const fin = a;
            const sid = fin.type === "pin" || fin.type === "symbol" ? fin.id : undefined;
            const pinNo = fin.type === "pin" ? fin.pin : undefined;
            // The page as the schematic window names it: its instance path (the anchor's own copy of a reused sheet, else the first).
            const file = sid ? docOf(sid)?.[0] : undefined;
            const page = file ? ("path" in fin && fin.path) || sheetInstances(project).find((x) => x.file === file)?.path : undefined;
            const ref = sid ? docOf(sid)?.[1].symbols.find((x) => x.uuid === sid)?.annotations[0]?.reference : undefined;
            const board = ref ? await this.designBoard(false).catch(() => null) : null;
            const side = ref ? board?.board.footprints.find((f) => f.refdes === ref)?.side : undefined;
            const net = pinNo && ref ? this.netlist().nets.find((n) => n.nodes.some((x) => x.ref === ref && x.pin === pinNo)) : undefined;
            const node = net?.nodes.find((x) => x.ref === ref && x.pin === pinNo);
            const name = fin.type === "net" ? fin.name : [node?.pinName && node.pinName !== pinNo ? node.pinName : "", net && !/^Net-\(/.test(net.name) ? net.name : ""].filter(Boolean).join(", ");
            const e: StepEnd = { anchor: a, text: target.trim(), ...(id !== here ? { cell: id } : {}), ...(page ? { page } : {}), ...(side ? { side } : {}), ...(name ? { name } : {}) };
            return e;
          });
          ends.push({ ok: true, target, end });
        } catch (e) {
          ends.push({ ok: false, target, error: (e as Error).message });
        }
      }
      return { ends };
    },
    "steps.show": ({ walkthrough, step, cell }, client) => {
      const home = cell ?? this.designIdOf(client);
      const od = home ? this.opened.get(home) : undefined;
      if (!home || !od) throw new Error(home ? `Open ${home} to show its steps` : "No cell is open");
      const w = od.engine.state.walkthroughs[walkthrough];
      if (!w) throw new Error(`No steps ${walkthrough} in ${home}`);
      const i = Math.max(0, Math.min(w.steps.length - 1, Math.floor(step) - 1));
      const index = this.cellsNow(), marks = stepMarks(w, i, (id) => this.idNow(id, index));
      const byCell = marksByCell(marks, home);
      let shown = 0;
      const closed: string[] = [];
      // Every open cell: this step's marks where they go, every other step's taken away (only one step's up at a time).
      for (const [id, o] of this.opened) {
        const mine = byCell.get(id) ?? { marks: [], blackOnly: [] };
        // Something there to take away: a step's marks, or probes the chat showed with plain probe.show (e9: showing a
        // step clears every probe the chat showed before). step.show itself removes only what the shower may (D0491).
        const st = o.engine.state;
        const forWhom = client.actor.kind === "agent" ? client.actor.onBehalfOf : client.actor.id;
        const has = Object.values(st.overlays).some((x) => {
          if (x.group?.startsWith("step:")) return true;
          if (x.kind !== "probe") return false;
          const by = st.provenance[x.uuid]?.createdBy;
          return by?.kind === "agent" && (!forWhom || by.onBehalfOf === forWhom);
        });
        if (!mine.marks.length && !has) continue;
        const r = this.as({ pinned: o }, () => this.dispatchFrom(client.actor, [{ type: "step.show", args: { plan: walkthrough, n: i + 1, marks: mine.marks, blackOnly: mine.blackOnly } }] as never, `${w.title}: step ${i + 1}`));
        shown += r.created.length;
      }
      for (const id of byCell.keys()) if (!this.opened.has(id)) closed.push(id);
      const out: StepShown = { cell: home, walkthrough, step: i + 1, of: w.steps.length, places: placesOf(marks, home), closed, shown };
      // An agent's: the person's window follows it (windows, the card's current step).
      if (client.actor.kind === "agent") for (const c of this.windowsFor(client)) this.send(c, { event: "steps", data: { ...out, by: client.actor } });
      // The schematic goes to the step's first mark on this cell, as a probe always brought up its sheet (D0071).
      const first = marks.flatMap((m) => (m.type === "probe" ? [m.red, ...(m.black ? [m.black] : [])] : m.type === "arrow" ? [m.from, m.to] : [m.at])).find((e) => (e.cell ?? home) === home);
      if (first) for (const c of this.windowsFor(client)) if (this.designIdOf(c) === home) this.send(c, { event: "view", data: { anchor: first.anchor, sections: [], by: client.actor } });
      return out;
    },
    "steps.clear": ({ walkthrough }, client) => {
      let cleared = 0;
      for (const o of this.opened.values()) {
        if (!Object.values(o.engine.state.overlays).some((x) => x.group?.startsWith(walkthrough ? `step:${walkthrough}:` : "step:"))) continue;
        const before = Object.keys(o.engine.state.overlays).length;
        this.as({ pinned: o }, () => this.dispatchFrom(client.actor, [{ type: "step.clear", args: walkthrough ? { plan: walkthrough } : {} }] as never, "steps done"));
        cleared += before - Object.keys(o.engine.state.overlays).length;
      }
      return { cleared };
    },
    // A text file at a line, lines highlighted (D0142): like view.openTab, only to the person the asker acts for.
    "view.openFile": (raw, client) => {
      const req = checkFileRequest(raw);
      let delivered = 0;
      for (const c of this.windowsFor(client)) {
        this.send(c, { event: "openFile", data: { ...req, by: client.actor } });
        delivered++;
      }
      return { delivered };
    },
    // Workbench tabs (D0088): like view.show, only to the person the asker acts for.
    "view.openTab": (raw, client) => {
      const req = checkTabRequest(raw);
      let delivered = 0;
      for (const c of this.windowsFor(client)) {
        this.send(c, { event: "tab", data: { ...req, by: client.actor } });
        delivered++;
      }
      return { delivered };
    },
    // The BOM & configs window (Qixi Q0115): checked against the cell's own variants, then to the person's windows.
    "view.bom": async (raw, client) => {
      const w: WholeBom = await this.handlers["bom.whole"](raw.cell ? { cell: String(raw.cell) } : {}, client);
      const req = { ...checkBomView(raw, w), cell: w.cell };
      let delivered = 0;
      for (const c of this.windowsFor(client)) {
        this.send(c, { event: "bomView", data: { ...req, here: this.designIdOf(c) === w.cell, by: client.actor } });
        delivered++;
      }
      return { delivered, cell: w.cell };
    },
    // Browser-kept settings (theme, key strip; batch 29 f3, D0498): to every window of the person the asker acts for,
    // whatever cell or app it shows (Zhinü and Niulang both apply it), not only those on the asker's cell.
    "view.setLocal": (raw, client) => {
      const req = checkLocalSetting(raw);
      // An agent acting for nobody has no person whose windows these are: refused, as its prefs are (never everyone's).
      const forWhom = personOf(client.actor);
      let delivered = 0;
      for (const c of this.clients.values()) {
        if (c.actor?.kind !== "human" || c.actor.id !== forWhom) continue;
        this.send(c, { event: "local", data: { ...req, by: client.actor } });
        delivered++;
      }
      return { delivered };
    },
    // Pointing at a button by its name (Q0127): every page of the person looks, and only the ones asked may answer.
    "view.point": async (raw, client) => {
      const req = checkPoint(raw), person = personOf(client.actor), leads = this.leaderOf(client);
      // A single window's own connection inside a page is that page again (D0456).
      const pages = [...new Set([...(person ? this.windowsOf(person) : []), ...(leads && !leads.scoped && leads.actor?.kind === "human" ? [leads] : [])])];
      if (!pages.length || (req.clear && !this.ringing.delete(client))) return { delivered: 0, pages: [] };
      if (!req.clear) this.ringing.add(client);
      if (!this.pointers.has(client)) this.pointers.set(client, randomUUID());
      const from = this.pointers.get(client)!, ask = randomUUID(), answers = new Map<string, PointAnswer>();
      await new Promise<void>((done) => {
        const late = setTimeout(done, req.clear ? CLEAR_MS : POINT_MS);
        this.pointing.set(ask, { asked: new Set(pages.map((c) => c.id)), answer: (id, a) => {
          answers.set(id, a);
          if (answers.size === pages.length) (clearTimeout(late), done());
        } });
        for (const c of pages) this.send(c, { event: "point", data: { ...req, ask, from, by: client.actor ?? { kind: "human", id: person } } });
      });
      this.pointing.delete(ask);
      return { delivered: pages.length, pages: [...answers.values()] };
    },
    "view.pointed": (raw, client) => {
      const p = this.pointing.get(String(raw?.ask));
      if (p?.asked.delete(client.id)) p.answer(client.id, checkPointAnswer(raw.answer));
      return null;
    },
    // Plot ops for the person's Plot tab (D0123): like view.openTab, only to the person the asker acts for.
    "view.plot": (raw, client) => {
      const req = checkPlotRequest(raw);
      let delivered = 0;
      // A Plot window named by its id (D0505) is on whichever page reported it, whatever cell that page shows.
      // Only the asker's person's pages, and the one that reported it last (D0505 review fix 5).
      const forWhom = client.actor.kind === "agent" ? client.actor.onBehalfOf : client.actor.id;
      const pages = req.window ? [...this.clients.values()].filter((c) => c.actor?.kind === "human" && (!forWhom || c.actor.id === forWhom) && c.plotWindows?.list.some((w) => w.id === req.window)).sort((a, b) => b.plotWindows!.at - a.plotWindows!.at).slice(0, 1) : [];
      for (const c of pages.length ? pages : this.windowsFor(client)) {
        this.send(c, { event: "plot", data: { ...req, by: client.actor } });
        delivered++;
      }
      return { delivered };
    },
    // Exploding sub-sheets in the view (D0091): like view.show, only to the person the asker acts for.
    "view.explode": (raw, client) => {
      const req = checkExplodeRequest(raw);
      let delivered = 0;
      for (const c of this.windowsFor(client)) {
        this.send(c, { event: "explode", data: { ...req, by: client.actor } });
        delivered++;
      }
      return { delivered };
    },
    ...unitHandlers(() => this.unit, personOf),
    // Masks (D0389): workspace files over the libraries' domains; availability from data on this computer only.
    ...maskHandlers(this.maskHost, this.maskDeps),
    ...partHandlers(() => this.parts, (q, t) => this.localParts(q, t), (r) => (this.engine ? partTarget(this.engine.state, r) : undefined)),
    // The Plot stands on its own (D0505, batch 31 f1, f5): a file named against its own cell; the person's Plot windows.
    ...plotHandlers(
      {
        workspace: () => this.workspace,
        cellAt: async (cellDir) => {
          const ws = this.workspace;
          if (!ws) return undefined;
          const rel = (dir: string) => relative(ws, itemDir(dir)).replace(/\\/g, "/");
          const index = this.cellsNow(), scan = scanWorkspace(ws, index);
          let d: { id: string; name: string; dir: string } | undefined = scan.find((w) => rel(w.dir) === cellDir);
          // A cell open somewhere whose folder holds only its runs so far (a KiCad cell not changed yet): its engine.
          if (!d) for (const [id, o] of this.opened) {
            const dir = designDir(ws, id, scan, index);
            if (dir && rel(dir) === cellDir) {
              d = { id, name: o.engine.state.name, dir };
              break;
            }
          }
          if (!d) return undefined;
          const project = this.opened.get(d.id)?.engine.state ?? (() => {
            const saved = readProjectDir(d.dir);
            return saved ? loadProject(saved).project : undefined;
          })();
          return project ? { id: d.id, name: d.name, project } : undefined;
        },
        plotOfFile: (file, plot) => this.plotOfKbFile(file, plot),
        runFile: (client, run) => {
          const d = this.design;
          const ws = this.workspace;
          const p = this.engine?.state;
          if (!d || !p) return {};
          // Never the agent's scratch run for "latest" (batch 31 f1: "a scratch run should never count as latest").
          const runs = runsOf(p).filter((r) => r.plots.length && !r.error);
          const r = run === "latest" ? runs.find((x) => x.sim !== SCRATCH_SIM) : runs.find((x) => x.uuid === run || x.uuid.startsWith(run));
          if (!r) return {};
          const folder = ws ? designDir(ws, d.id) : undefined;
          if (!r.dir || !ws || !folder) return { uuid: r.uuid };
          const cell = relative(ws, itemDir(folder)).replace(/\\/g, "/");
          // The run's dir is its point (or scratch) folder in the design's map (`sims/runs/<t>/points/1/<test>`); the
          // map puts `sims/` in the simulation view (M's designFilePlace, Q0016).
          const path = `${cell}/${designFilePlace(`${r.dir}/out.raw`).replace(/\\/g, "/")}`;
          if (!existsSync(join(ws, path))) return { uuid: r.uuid };
          return { file: kbFileId(path), label: plotFileWhat(path).label, uuid: r.uuid };
        },
      },
      {
        set: (c, list) => {
          const client = this.clients.get(c.id);
          if (client) client.plotWindows = { list, at: Date.now() };
        },
        of: (asker) => {
          const forWhom = asker.actor.kind === "agent" ? asker.actor.onBehalfOf : asker.actor.id;
          const pages = [...this.clients.values()].filter((c) => c.actor?.kind === "human" && (!forWhom || c.actor.id === forWhom) && c.plotWindows).sort((a, b) => b.plotWindows!.at - a.plotWindows!.at);
          // The page reported last holds the window used last; another page's "focused" is older.
          return pages.flatMap((c, i) => c.plotWindows!.list.map((w, k, all) => {
            const { focused, ...rest } = w;
            return { ...rest, ...(i === 0 && focused ? { focused: true } : {}), ...(i === 0 && k === all.length - 1 ? { latest: true } : {}) };
          }));
        },
      },
    ),
    // Computed traces in Python (D0503): the person's Python first, Pyodide the backup.
    ...pythonHandlers({
      runner: () => this.python,
      plotOfFile: async (file, plot, pick) => this.plotOfKbFile(file, plot, pick),
      project: () => (this.design && this.engine ? this.engine.state : undefined),
      prefsOf: (a) => this.pythonPrefs(a),
    }),
    // Simulation (D0098): netlist in core, ngspice run here.
    ...this.code.handlers(),
    ...this.arduino.handlers({
      // D0540: an agent's download waits for its person, in their chat; which of the two it is, only they choose (prefs.set).
      ask: async (c, card) => {
        if (this.prefs.get(personOf(c.actor)).agentLibraries === "go") return;
        await this.askItsPerson(c as Client, { tool: "arduino", ...card });
      },
    }),
    ...textHandlers({
      kb: () => this.workspace,
      cell: () => this.design?.id,
      folder: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
      path: (root, path) => this.folderPath(root, path),
      edits: (c) => this.writesText(c as Client),
      owner: (c) => this.standing(c as Client)?.level === "owner",
      flush: () => this.flush(),
      changed: () => this.design && this.toDesign(this.design.id, "files", { designId: this.design.id }),
      simChanged: () => this.broadcast("simModels", { at: new Date().toISOString() }),
    }),
    ...this.arms.handlers,
    ...this.senseSources.handlers,
    ...wiringHandlers({ changed: () => this.design && this.broadcast("wiring", { cell: this.design.id }), project: () => this.requireEngine().state, netlist: () => this.netlist(), kb: () => this.workspace, dir: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined), make: () => void (this.workspace && this.design && this.folderFor(this.design)) }),
    ...simHandlers({
      engine: () => this.requireEngine(),
      ownersCall: () => this.ownersCall(),
      configDir: () => this.configDir ?? process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"),
      sourceDir: () => (this.design && !this.design.own ? dirname(join(this.design.dir, this.design.root)) : undefined),
      exportDir: () => {
        // No cell open: the protocol's own words, not a TypeError (batch 40 rf; c3 fixed the agent tools only).
        if (!this.design) throw new Error("No cell is open. Open a cell first.");
        return this.workspace ? this.folderFor(this.design) : join(tmpdir(), "zhinu-export", this.design.id.replace(/[^\w.-]+/g, "_"));
      },
      still,
      filesChanged: () => this.design && this.toDesign(this.design.id, "files", { designId: this.design.id }),
      workspace: () => this.workspace,
      modelsChanged: () => this.broadcast("simModels", { at: new Date().toISOString() }),
      designFolder: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
      boardCopper: () => (this.features.on().has("parasitics") && this.workspace && this.design ? keptCopper(this.layoutEd.layout(), designDir(this.workspace, this.design.id)) : undefined),
      keepRaw: (a) => {
        try {
          return this.prefs.get(personOf(a)).simKeepRaw ?? SIM_KEEP_RAW_DEFAULT;
        } catch {
          return SIM_KEEP_RAW_DEFAULT; // an agent acting for nobody: the default
        }
      },
      // Q0016: a point's outputs in Python (D0503's runner, contained as an agent's script: setups may be agent-written).
      evaluate: (code, plot, a) => {
        return this.python.run(requestFor(code, plot), "agent", undefined, this.pythonPrefs(a));
      },
      // Q0016: testbench cells, made in the device's project and not opened.
      makeCell: async (a, { project, library, folder, name: asked, ownName }) => {
        const name = ownName ? this.ownName(asked, { project, library }) : asked;
        if (!folder) this.nameFree(name, { project, library }); // a bench's folder is looked at when it is made
        const r = await this.createDesign(name, { actor: a } as never, undefined, undefined, library ? undefined : project, false, library ? { library, ...(folder ? { folder } : {}) } : undefined);
        const ws = this.workspace!;
        const cellDir = itemDir(designDir(ws, r.designId) ?? "");
        const path = relative(ws, cellDir).split(sep).join("/");
        let id = cellNameOf(path) || r.designId;
        try {
          id = readCellReadme(readFileSync(join(cellDir, "README.md"), "utf8"))?.meta.id ?? id;
        } catch {
          /* no README: the folder name */
        }
        return { cell: r.designId, path, id };
      },
    }),
    "session.map": async (p, client) => {
      if (p?.watch) this.map.subscribe(client.id);
      else if (p?.watch === false) this.map.unsubscribe(client.id);
      return this.map.map(client.app);
    },
    // Heavy jobs (D0251): what runs, and stopping one. Stopping is like starting a run: annotate.
    "jobs.list": () => ({ jobs: this.jobs.list(), workers: this.jobs.workerInfo() }),
    "jobs.cancel": ({ id }, client) => {
      const j = this.jobs.get(id);
      if (!j) throw new Error(`No job ${id}`);
      if (j.state !== "running") return { cancelled: false, job: j };
      this.jobs.cancel(id, client.actor.kind === "human" ? client.actor.id : client.actor.model);
      return { cancelled: true, job: this.jobs.get(id) ?? j };
    },
    "chat.status": async (p, client) => {
      const at = this.chatWindowOf(client).id, ai = this.chat.routeOf(at), allowed = (h: string) => this.picturesOk(this.named(client), h, ai);
      if (p?.computer === true && this.standing(client)?.level === "owner") return this.chat.status((h) => this.picturesOk(this.named(client), h, this.chat.computer()));
      // Before the wait: `mine` is of the same moment as the route.
      const mine = client.actor.kind === "human" ? this.ai.mineOf(client) : undefined;
      const s = await this.chat.status(allowed, { route: ai }), who = this.named(client);
      const asks = ai && client.actor.kind === "human" ? [this.chat.goesTo(ai), this.chat.picturesGoTo(ai)].filter((x, i, all): x is AiAsk => !!x && !this.safety.agreed(who, x.id) && all.findIndex((y) => y?.id === x.id) === i) : [];
      // An agent in a room of somebody who is still here.
      if (client.actor.kind === "human") for (const a of this.wanted.get(who.id ?? personKey(who.name))?.values() ?? []) if (!this.safety.agreed(who, a.id) && (!this.gate?.signIn || this.gate.store.people().some((p) => agentService(p.id) === a.id))) asks.push(a);
      return { ...s, ...(mine ? { mine } : {}), ...(asks.length ? { asks } : {}) };
    },
    "chat.configure": async ({ config }, client) => {
      // Every conversation starts again with the new model: each is told where the person is again (review fix 1).
      this.chatFocusSent.clear();
      const s = await this.chat.configure(config, (h) => this.picturesOk(this.named(client), h, this.chat.computer()));
      // Pages open meanwhile: whom an @ there can call has changed (Qixi Q0450).
      for (const c of this.clients.values()) if (!c.info.inProcess && c.actor?.kind === "human" && this.standing(c)?.level === "owner") this.send(c, { event: "ai", data: null });
      return s;
    },
    "chat.send": (p, client) => {
      const { text, attachments: raw, focus, ask, ai: as, called: calledAs } = p, again = this.rows.has(p);
      if (client.actor.kind !== "human") throw new Error("The built-in chat is for people; agents can use the session directly.");
      if (typeof text !== "string") throw new Error("A message is text");
      const attachments = checkAttachments(raw);
      /** Its place in a message that calls several (Q0450), when it isn't the first one's. */
      const row = this.rows.get(p) ?? firstInRow(p.next, as, calledAs, this.programNames(p.programs));
      // The one that the message calls, for this message (Q0450), else the one they chose. `route` checks that it is open to them.
      if (as !== undefined && typeof as !== "string") throw new Error("An AI is called by its id");
      const called = typeof calledAs === "string" && calledAs.trim() ? oneLine(calledAs, 80) : undefined;
      const ai = this.chat.routeOf(client.id, undefined, as);
      if (!ai) throw new Error(this.chat.whyNone(client.id, as));
      // Asked before anything of it is kept: "Not now" leaves no trace, and the page sends it again after the OK (Q0420).
      this.chat.mayGo(client.actor.id, this.chat.goesTo(ai));
      // Those that come after it as well: all of them can answer, or nothing is sent.
      const routes = [ai, ...row.next.map((x) => {
        const r = this.chat.routeOf(client.id, undefined, x.ai);
        if (!r) throw new Error(`${x.called}: ${this.chat.whyNone(client.id, x.ai)}`);
        if (r.own && attachments.length) throw new Error(`${x.called}: ${NO_PICTURES}`);
        this.chat.mayGo(client.actor.id, this.chat.goesTo(r));
        return r;
      })];
      // Programs of their own that it calls as well (Q0510): all of them can get it, or nothing is sent. Once, not again for the next in the row.
      const programs = again || !p.programs?.length ? undefined : this.toPrograms(client, p.programs, text, [row.me, ...row.next.map((x) => x.called)], "question", attachments.filter((a) => a.kind === "file").length);
      this.ai.settle(client.id);
      this.chat.refresh(client.id, as); // another AI than the last answer's: told where the person is and what was said
      // The person's own images leave the computer only after they said yes for that host (D0144).
      for (const r of routes) {
        const route = this.chat.imagesRoute(r);
        if (route.host && attachments.some((a) => a.kind === "image" && a.image) && !this.picturesOk(this.named(client), route.host, r)) throw consentNeeded("images", route.host, route.label);
      }
      // The exchange is saved where it was asked (D0057, D0316): in the window's current chat (D0315), or a new one in its
      // home (the design's, the Niulang item's, else the knowledge base's). A conversation gets a recap of that chat.
      const d = this.design;
      const answer: string[] = [], tools: string[] = [];
      const cards: { cell: string; walkthrough: string }[] = [];
      // Claude Code's cards and their answers (Qixi Q0015 review fix 8, D0016): kept with the exchange, with who answered.
      const cardsAsked = new Map<string, { tool: string; title: string }>();
      const permissions: NonNullable<ChatExchange["permissions"]> = [];
      const home = this.chatHomes(client)[0];
      // The cell the person is on (its folder name, when it has one): joins the chat's cells (Q0019), never its home.
      const own = this.ownHome(client);
      const onCell = typeof own?.cell === "string" ? own.cell : undefined;
      this.sayCutOff();
      let target: { dir?: string; id: string; fresh?: boolean; title?: string } = this.currentChat(client) ?? { id: newChatId(host.now()), fresh: true };
      if (programs && (!this.workspace || (!target.dir && !home))) throw new Error("This Qixi keeps no chats, so programs of your own can't be called from here");
      const me = this.named(client);
      // One answer at a time in a chat, also when another page of theirs asked, or one that is away (Q0250).
      if (this.turns.running().some((t) => t.window !== client.id && samePerson(t.person, me.name) && t.who === me.id && t.chat.id === target.id && t.chat.dir === target.dir)) throw new Error("This chat is still being answered: wait for it, or stop it. To ask something else meanwhile, start a new chat");
      this.chatCurrent.set(client.id, target);
      const history = target.dir && !target.fresh ? readChat(target.dir, target.id) : [];
      // Another chat than the conversation's: that one's agent conversation stops here, this one's starts (resumed below).
      const convKey = target.id === LEGACY_CHAT_ID ? `${target.dir}#${target.id}` : target.id;
      if (this.chatConv.get(client.id) !== convKey && !this.chat.windowState(client.id)?.running) {
        if (this.chatConv.has(client.id)) this.chat.drop(client.id);
        this.chatConv.set(client.id, convKey);
        this.chatFocusSent.delete(client.id); // a new conversation is told where the person is
      }
      // Claude Code resumes its own conversation of this chat (D0155); the chat migrated from a design's old transcript
      // keeps the key it had (the design), so the conversation before D0315 goes on.
      // A legacy chat moved into chat/ (D0468) has an id of its own and is marked `legacy`: it keeps the design's key too.
      const targetMeta = target.dir && !target.fresh ? findChat(target.dir, target.id) : undefined;
      const legacyChat = target.id === LEGACY_CHAT_ID || !!targetMeta?.legacy;
      const resumeKey = !legacyChat ? `chat:${target.id}` : own?.kind === "design" && own.id && this.inHome(own, target.dir, target.id) ? own.id : `chat:${this.workspace && target.dir ? relKey(this.workspace, target.dir) : ""}#${target.id}`;
      const app = client.app ?? (client.designId || d ? "zhinu" : undefined);
      // Where the person is (D0447): told to the model when it changed since the last message (a new conversation
      // always), and kept with the exchange. A client with no page (MCP) sends no focus; the server's part still counts.
      const where = whereOf(this.whereKnown(client), focus && typeof focus === "object" ? focus : undefined);
      const lastSaved = history.findLast((x) => x.note === undefined);
      // The name its cell has now: a KiCad file saved for the first time is the same cell, not another one (Qixi Q0084).
      const last = lastSaved && { ...lastSaved, ...(lastSaved.design ? { design: this.idNow(lastSaved.design) } : {}), ...(lastSaved.item ? { item: this.idNow(lastSaved.item) } : {}) };
      // Compared and kept without the "they switched" sentence (review fix 2); a window with no live conversation (new,
      // dropped by New chat, another chat or a model change) is always told (review fix 1).
      const base = focusLine(where);
      const line = focusLine(where, last);
      const told = this.chat.hasConversation(client.id) ? this.chatFocusSent.get(client.id) : undefined;
      const switched = !!last && !!placeKey(last) && !!placeKey(where) && placeKey(last) !== placeKey(where);
      // To the AI on their own computer what they typed and which cell is open, by its plain id: a name may be somebody else's words (Q0270).
      const inRow = rowLine(row, !!ai.own), words = inRow ? `${inRow}\n\n${text}` : text;
      const modelText = ai.own ? `${ownLine(where)}\n\n${words}` : line && (base !== told || switched) ? `${line}\n\n${words}` : words;
      const whereSaved = { ...(where.design ? { design: where.design } : {}), ...(where.item ? { item: where.item } : {}), ...(where.place ? { place: where.place } : {}), ...(where.window ? { window: where.window } : {}) };
      // What was answered to this message before is told whole (rowLine).
      const before = history.filter((x) => !row.at.includes(x.at)), recap = recapOf(before);
      // Stats and wires for the session map (D0078): no content, only that something passed.
      const cfg = ai.config;
      const statKey = SessionMapHost.chatKey(cfg.provider, cfg.model);
      const started = Date.now(), askedAt = host.now();
      const owned = client.owned, asker = me.id; // who asked, though they may be removed before the answer comes
      const asked = isAsk(ask) ? askedKey(ask) : undefined;
      let failed: string | undefined;
      /** What a program on somebody's computer says is theirs alone (Q0270): shown to them, in no file and not on the session map. */
      let ownWhy: string | undefined;
      let chatDir: string | undefined;
      // The answer as it stands, for the pages that show it: this one, or one its person comes back with (Q0250).
      if (this.chat.windowState(client.id)?.running || this.turns.of(client.id)) throw new Error("Still answering the previous message");
      // Claude Code in the chat has tools of its own for files, which Qixi can't take from it: with No it isn't asked at all.
      const route = this.chat.routeOf(client.id, undefined, as);
      if (route?.config.provider === "claude-code" && !this.sharedRooms().toolsAlone(client.id, aiIdOf(route))) throw new Error("Claude Code can't answer without tools, and you let it use none in Only me: change that in Your account, Your agents, or ask another AI");
      // Before the question counts as asked: a conversation with another AI than this page's ends here, and not the answer with it.
      this.handOver(client, convKey);
      this.chat.refresh(client.id, as);
      const turn = this.turns.start({ person: me.name, who: asker, window: client.id, chat: { id: target.id, ...(target.dir ? { dir: target.dir } : {}), ...(target.fresh ? { fresh: true } : {}) }, place: placeKey(where), question: text, at: askedAt, ...(called !== undefined ? { called, ...(as ? { calledAi: as } : {}) } : {}), ...(row.n ? { follows: row.n } : {}), attachments: row.n ? [] : attachments.map(({ video: _v, file, ...a }) => (file && !a.title ? { ...a, title: file.name } : a)), asked });
      // The page shows whose turn it is, before anything that this one says.
      if (row.n) this.toPages(turn, resumeOf(turn));
      let model = "", isOver = false, answers = () => model;
      /** Too many steps, or it declined: this one's end, not the row's. */
      let short: string | undefined;
      const say = (e: ChatEvent) => {
        this.turns.record(turn, e);
        this.toPages(turn, e);
      };
      const sayBy = () => { const m = answers(); if (m) say({ type: "by", model: m }); };
      const on = (data: ChatEvent) => {
        // It was ended here already: what still comes is too late, and saved nowhere.
        if (isOver) return;
        if (data.type === "done") return end();
        if (!(data.type === "info" && data.short)) say(data); // the end says it
        if (data.type === "tool_call") this.map.pulse("model:chat.cmd->agent:chat.in");
        if (data.type === "error") {
          failed = data.text;
          if (ai.own) ownWhy = saidByQixi(data.text);
        }
        if (data.type === "info" && data.short) turn.why ??= short = data.text;
        if (data.type === "info" && /can't see images/.test(data.text)) this.map.visionRefused(statKey);
        if (data.type === "text") answer.push(data.text), sayBy();
        if (data.type === "tool_call") tools.push(data.name);
        if (data.type === "permission") cardsAsked.set(data.request.id, { tool: data.request.tool, title: data.request.title });
        if (data.type === "permission_done") {
          const q = cardsAsked.get(data.id);
          if (q) permissions.push({ ...q, answer: data.answer, ...(data.by ? { by: data.by } : {}), at: host.now() });
        }
        if (data.type === "tool_result" && !data.isError) {
          const m = STEP_CARD_RE.exec(data.text);
          if (m && !cards.some((c) => c.walkthrough === m[2])) cards.push({ cell: m[1]!, walkthrough: m[2]! });
        }
      };
      const end = () => {
        if (isOver) return;
        isOver = true;
        // Stopped, a new chat, nobody there any more: that is the end of those still to come as well.
        const cut = (turn.why !== undefined && turn.why !== short) || failed === ENDED.place, notAsked = cut && row.next.length ? ` ${notAskedOf(row.next.map((x) => x.called))}` : "";
        this.map.turn(statKey, Date.now() - started, ownWhy !== undefined ? "Their computer gave no answer" : failed);
        model = answers();
        // Never an empty answer without a word (Q0250).
        if (turn.why === undefined && failed !== undefined) turn.why = failed === ENDED.place ? failed : `This answer isn't finished: ${ownWhy ?? failed}`;
        else if (turn.why === undefined && !answer.join("").trim() && !cards.length) say({ type: "error", text: (turn.why = ENDED.nothing) });
        else if (turn.why !== undefined && turn.why !== ENDED.stopped && turn.why !== ENDED.newChat) say({ type: "error", text: `${turn.why}${notAsked}` });
        else if (notAsked) say({ type: "info", text: notAsked.trim() });
        const ended = turn.why, unseen = ![turn.window, ...turn.readers].some((id) => this.clients.has(id));
        let saved: ChatExchange | undefined;
        // Nothing here may throw: the answer is over, and nobody is left to catch it.
        if (this.workspace && (target.dir || home)) try {
          const dir = target.dir ?? home!.ensure();
          // A new chat is filed under no cell (Q0019); the cell it was asked on joins its cells. Before D0468's layout a
          // design's folder held its chats (no cell to name).
          const cell = onCell ?? (!target.dir && home!.ensureCell ? home!.ensureCell() : undefined);
          mkdirSync(dir, { recursive: true });
          const at = host.now();
          saved = { at, askedAt, by: client.actor.id, model, question: text, answer: answer.join("\n\n"), tools, ...(cards.length ? { cards } : {}), ...(permissions.length ? { permissions } : {}), ...(attachments.length && !row.n ? { attachments: saveAttachments(dir, at, attachments) } : {}), ...(app ? { app } : {}), ...whereSaved, ...(ended !== undefined ? { ended: `${ended}${notAsked}` } : {}), ...(asked ? { asked } : {}), ...(called !== undefined ? { called, ...(as ? { calledAi: as } : {}) } : {}), ...(row.n ? { follows: row.n } : {}) };
          appendExchange(dir, target.id, saved, cell, asker);
          // What was asked counted when it was sent; the answer is as long as whoever they ask makes it.
          const counted = this.limited(client);
          if (counted !== undefined) this.limits!.wrote(counted, Buffer.byteLength(JSON.stringify(saved)) - Buffer.byteLength(JSON.stringify(text)));
          const pk = placeKey(where);
          if (pk) this.chatFollowed.set(personOf(client.actor), pk, { dir, id: target.id });
          // A name the agent gave while the first answer was coming (name_chat).
          if (target.title) renameChat(dir, target.id, target.title, "agent");
          // The windows that show it stay in this chat (unless one opened another meanwhile).
          for (const w of [turn.window, ...turn.readers]) {
            const now = this.chatCurrent.get(w), c = this.clients.get(w);
            if (c && (!now || now.id === target.id) && (c !== client || client.owned === owned)) this.chatCurrent.set(w, { dir, id: target.id });
          }
          target = { dir, id: target.id };
          turn.chat = { dir, id: target.id };
          turn.savedAt = at;
          if (home?.kind === "design" && home.id && dir === home.ensure()) this.toDesign(home.id, "files", { designId: home.id });
          chatDir = dir;
        } catch (e) {
          console.error(`Qixi: a chat couldn't be saved: ${(e as Error).message}`);
          say({ type: "error", text: `This answer isn't saved: ${(e as Error).message}` });
        }
        this.turns.end(turn, unseen, saved ? (saved.attachments ?? []) : undefined);
        this.askedStore.done(turn.id);
        // The window's own log, for the person's other chats (D0291): saved or not (a test design, no workspace).
        {
          const entry = saved ?? { at: host.now(), by: client.actor.id, model, question: text, answer: answer.join("\n\n"), tools, ...(cards.length ? { cards } : {}), ...(permissions.length ? { permissions } : {}), ...(attachments.length ? { attachments: attachments.map((a) => ({ ...(a.title ? { title: a.title } : {}), ...(a.kind ? { kind: a.kind } : {}), ...(a.id ? { id: a.id } : {}) })) } : {}) };
          this.chatLog.finish(turn.window, forReading(entry, chatDir, this.workspace));
        }
        // The next AI that the message calls, in the window that has the chat now. The page hears "done" and a phone its notice after the last one.
        if (!cut && row.next.length && this.nextInRow(turn, p, { ...row, at: [...row.at, ...(saved ? [saved.at] : [])], said: [...row.said, { by: called ?? model, words: answer.join("\n\n").trim() }] })) return toldOver?.("stopped", {});
        this.toPages(turn, { type: "done" });
        // Its chat by the answer itself: what the window knew of it may be gone with the window.
        toldOver?.(ended === ENDED.stopped || ended === ENDED.newChat || ended === ENDED.signedOut ? "stopped" : ended !== undefined ? "failed" : drew(tools) ? "drawing" : "done", { chat: turn.chat.id, cell: onCell });
        // Nobody is there: the conversation ends here, and the next question is told what was said. Else the agent is in the window that shows it.
        if (this.away.has(turn.window) && !this.clients.has(turn.window)) queueMicrotask(() => this.endAnswer(turn.window, ENDED.page));
        else this.agentsMove(turn.window);
      };
      this.ending.set(turn, end);
      const toldOver = this.answerNews?.began(asker);
      try {
        this.chat.send(client.id, client.actor, modelText, on, recap || undefined, attachments, (u) => this.map.usage(statKey, u), resumeKey, { ai: as, since: (at, by) => recapOf(before.filter((x) => x.at > at && x.model !== by)) });
      } catch (e) {
        this.turns.forget(turn); // it never began
        toldOver?.("stopped", {});
        throw e;
      }
      answers = this.chat.modelIn(client.id);
      model = answers();
      // It went, so the programs get it too: now, and not when the answers here are there.
      if (programs) try {
        const dir = target.dir ?? home!.ensure();
        const pictures = attachments.filter((a) => a.kind !== "file");
        this.keepFor(client, programs, text, { dir, id: target.id }, onCell ?? (!target.dir && home!.ensureCell ? home!.ensureCell() : undefined), { ...(pictures.length ? { noteAttachments: saveAttachments(dir, host.now(), pictures) } : {}), ...(app ? { app } : {}), ...whereSaved });
        if (target.title) renameChat(dir, target.id, target.title, "agent");
        target = { dir, id: target.id };
        turn.chat = { dir, id: target.id };
        this.chatCurrent.set(client.id, target);
        say({ type: "called", to: programs.to.map((t) => ({ ...t, state: "waits" })) });
      } catch (e) {
        say({ type: "error", text: `${programs.to.map((t) => t.name).join(" and ")} didn't get this: ${(e as Error).message}` });
      }
      const kept = target.dir ?? home?.dir;
      if (this.workspace && kept) try {
        this.askedStore.put(turn.id, { kb: this.workspace, at: host.now(), person: me.name, ...(asker !== undefined ? { who: asker } : {}), model, question: text, ...(asked ? { asked } : {}), ...(row.n ? { follows: row.n } : {}), ...(row.next.length ? { next: row.next.map((x) => x.called) } : {}), dir: relKey(this.workspace, kept), chat: target.id, ...(app ? { app } : {}), ...whereSaved, ...(onCell ? { cell: onCell } : {}) });
      } catch (e) {
        console.error(`Qixi: a question isn't noted on the disk: ${(e as Error).message}`); // only a stop of the server in the middle of it wouldn't be said
      }
      // Only once the model has it: a send refused (no model, still answering) tells the next one again (review fix 1).
      if (base) this.chatFocusSent.set(client.id, base);
      this.showElsewhere(turn);
      this.chatLog.start(client.id, client.actor.id, text, host.now()); // after send: a refused message (still answering) isn't logged
      this.map.changed(); // a conversation now runs
      return null;
    },
    // A note to oneself (Q0450): kept in the window's chat, and no AI gets it, now or later.
    "chat.note": ({ text, attachments: raw, focus, ask, program, programs: more }, client) => {
      if (client.actor.kind !== "human") throw new Error("Only a person writes notes to themselves here");
      if (typeof text !== "string") throw new Error("A note is text");
      const attachments = checkAttachments(raw);
      if (!text.trim() && !attachments.length) throw new Error("Write something first");
      const home = this.chatHomes(client)[0], cur = this.currentChat(client) ?? { id: newChatId(host.now()), fresh: true };
      if (!this.workspace || (!cur.dir && !home)) throw new Error("This Qixi keeps no chats, so it can't keep a note either");
      const asked = isAsk(ask) ? askedKey(ask) : undefined;
      const had = asked && cur.dir && !cur.fresh ? this.withCalls(client, readChat(cur.dir, cur.id)).slice(-40).filter((x) => x.asked === asked) : [];
      if (had[0]) return { ...had[0], ...(had[1] ? { beside: had.slice(1).flatMap((x) => x.toProgram ?? []) } : {}) }; // sent again by a page that didn't hear that it arrived
      // To a program of the person's own (Q0490): kept like a note, so no other AI is told of it.
      if (program !== undefined && attachments.some((a) => a.kind === "file")) throw new Error("Words, drawings and pictures go to a program of your own from here, and a PDF doesn't yet: take it out, or show it to it in its own window");
      const programs = program === undefined ? undefined : this.toPrograms(client, [program, ...(more ?? [])], text, [], "note");
      const own = this.ownHome(client), onCell = typeof own?.cell === "string" ? own.cell : undefined;
      const dir = cur.dir ?? home!.ensure(), cell = onCell ?? (!cur.dir && home!.ensureCell ? home!.ensureCell() : undefined);
      mkdirSync(dir, { recursive: true });
      const at = host.now(), where = whereOf(this.whereKnown(client), focus && typeof focus === "object" ? focus : undefined), app = client.app ?? (client.designId || this.design ? "zhinu" : undefined);
      const saved: ChatExchange = { at, by: client.actor.id, model: "", question: "", answer: NOTE_ANSWER, tools: [], note: text, ...(attachments.length ? { noteAttachments: saveAttachments(dir, at, attachments) } : {}), ...(app ? { app } : {}), ...(where.design ? { design: where.design } : {}), ...(where.item ? { item: where.item } : {}), ...(where.place ? { place: where.place } : {}), ...(where.window ? { window: where.window } : {}), ...(asked ? { asked } : {}) };
      if (programs) this.keepFor(client, programs, text, { dir, id: cur.id }, cell, saved);
      else appendExchange(dir, cur.id, saved, cell, this.named(client).id);
      if (cur.title) renameChat(dir, cur.id, cur.title, "agent"); // as for a first answer
      this.chatCurrent.set(client.id, { dir, id: cur.id });
      const pk = placeKey(where);
      if (pk) this.chatFollowed.set(personOf(client.actor), pk, { dir, id: cur.id });
      if (home?.kind === "design" && home.id && dir === home.ensure()) this.toDesign(home.id, "files", { designId: home.id });
      const [to, ...beside] = (programs?.to ?? []).map((t): ToProgram => ({ ...t, state: "waits" }));
      return to ? { ...saved, toProgram: to, ...(beside.length ? { beside } : {}) } : saved;
    },
    "chat.history": (p, client) => {
      this.sayCutOff();
      // The page that comes back is in the chat that is being answered (Q0250).
      const t = this.chatCurrent.has(client.id) ? undefined : this.turnFor(client, p?.ask);
      if (t) this.chatCurrent.set(client.id, (t.running && this.chatCurrent.get(t.window)) || { ...t.chat });
      const cur = this.currentChat(this.chatWindowOf(client));
      if (cur?.dir && !cur.fresh) this.chatShown.set(client.id, { dir: cur.dir, id: cur.id });
      else this.chatShown.delete(client.id);
      return this.withCalls(client, this.chatHistory(client));
    },
    "chat.now": (p, client) => {
      this.sayCutOff();
      const ask = isAsk(p?.ask) ? p.ask : undefined, t = this.turnFor(client, ask), goesOn = { goesOnMs: this.goesOnMs };
      if (t?.running) {
        // The page that asked, by the name only it knows, has the chat at once: its old connection may not be known to be gone.
        const proved = ask !== undefined && t.asked === askedKey(ask);
        if (t.window !== client.id) {
          if (!this.turns.of(client.id) && (proved || !this.clients.has(t.window))) this.takeOver(t, client, proved);
          else t.readers.add(client.id);
        }
      } else if (t && !t.unseen && !(t.savedAt !== undefined && t.savedAt > (p?.have ?? "") && Date.now() - t.over! < 60_000)) return ask ? { arrived: true, ...goesOn } : goesOn;
      if (t) {
        delete t.unseen;
        // As an event, so that it stands before every step that follows.
        this.send(client, { event: "chat", data: { ...resumeOf(t), ...(t.savedAt !== undefined && t.savedAt === p?.have ? { instead: true } : {}), ...(!t.running && t.why !== undefined ? { ended: t.why } : {}) } });
      }
      return ask ? { arrived: this.arrived(client, ask), ...goesOn } : goesOn;
    },
    // A folder of chats per design / item / knowledge base (D0315): list, reopen, rename, delete to the trash.
    // Chat index v4 (Qixi Q0019): one list, chats named by id; a window from before it is told to reload.
    "chat.list": (p, client) => {
      if (Number(p?.chatIndex) < CHAT_LIST_VERSION || p?.chatIndex === undefined) throw new Error(OLD_CHAT_CLIENT);
      return this.chatList(client, p.query);
    },
    "chat.open": (p, client) => {
      if (p && "home" in p) throw new Error(OLD_CHAT_CLIENT);
      const c = this.chatWindowOf(client);
      const id = p.id;
      const dir = this.chatDirOf(c, id);
      if (this.chat.windowState(c.id)?.running) throw new Error("Still answering: stop it or wait before opening another chat");
      if (this.chatCurrent.get(c.id)?.id !== id) this.chat.takeBack({ window: c.id }), this.turns.left(c.id); // its cards were in the chat it leaves
      this.chatCurrent.set(c.id, { dir, id });
      return this.withCalls(client, readChat(dir, id));
    },
    "chat.rename": (p, client) => {
      if (p && "home" in p) throw new Error(OLD_CHAT_CLIENT);
      const { id, title } = p;
      const c = this.chatWindowOf(client);
      let dir: string, which: string;
      if (id !== undefined) {
        dir = this.chatDirOf(c, id);
        which = id;
      } else {
        const cur = this.currentChat(c);
        if (!cur) throw new Error("This window has no chat to name");
        if (!cur.dir || cur.fresh) {
          // Named during its first answer: kept for when that is saved.
          cur.title = title.replace(/\s+/g, " ").trim().slice(0, 80);
          if (!this.chatCurrent.has(c.id)) this.chatCurrent.set(c.id, cur);
          const at = host.now();
          return { id: cur.id, title: cur.title, titleBy: client.actor.kind === "human" ? "person" : "agent", created: at, last: at, model: "", by: personOf(client.actor), exchanges: 0 };
        }
        dir = cur.dir;
        which = cur.id;
      }
      return summaryOf(renameChat(dir, which, title, client.actor.kind === "human" ? "person" : "agent"));
    },
    "chat.delete": (p, client) => {
      if (p && "home" in p) throw new Error(OLD_CHAT_CLIENT);
      const id = p.id;
      if (client.actor.kind !== "human") throw new Error("Only the person deletes a chat");
      const c = this.chatWindowOf(client);
      const dir = this.chatDirOf(c, id);
      const cur = this.currentChat(c);
      // In any window: the answer couldn't be saved any more.
      for (const [k, v] of [...this.chatCurrent, ...(cur ? [[c.id, cur] as const] : [])]) if (v.dir === dir && v.id === id && this.chat.windowState(k)?.running) throw new Error("Still answering in that chat: stop it first");
      trashChat(dir, id, client.actor.id, host.now());
      // Deleting the chat you are in: a new chat, as after New chat. Other windows in it start a new one too.
      for (const [k, v] of [...this.chatCurrent]) if (v.dir === dir && v.id === id) this.chat.takeBack({ window: k });
      if (cur?.dir === dir && cur.id === id) this.chatCurrent.set(c.id, { id: newChatId(host.now()), fresh: true });
      for (const [k, v] of this.chatCurrent) if (v.dir === dir && v.id === id) this.chatCurrent.set(k, { id: newChatId(host.now()), fresh: true });
      return null;
    },
    // A person's other chat windows (D0290) and reading their recent exchanges (D0291): their own only, read-only.
    "chat.windows": (_p, client) => this.chatWindows(personOf(client.actor), this.chatWindowOf(client).id),
    "chat.recent": ({ window, cell, design, kb, item, limit }, client) => this.chatRecent(client, { window, design: cell ?? design, kb, item, limit }),
    "chat.attachment": ({ path }, client) => {
      // From the chat the window shows (D0315), else its homes (an older message's picture).
      const c = this.chatWindowOf(client);
      // Every chat's pictures are in one folder: where people sign in, each sees those of their own chats only.
      if (this.strictly(client) || this.gate?.signIn) {
        const mine = this.listedHomes(c).some((h) => h.dir && existsSync(h.dir) && listChats(h.dir, this.named(client), h.cell, this.strictly(client)).some((m) => readChat(h.dir!, m.id).some((x) => shownIn(x).some((a) => a.image === path || a.video === path))));
        if (!mine) throw new Error(`No such chat attachment: ${path}`);
      }
      const dirs = [this.currentChat(c)?.dir, ...this.chatHomes(c).map((h) => h.dir)].filter((x): x is string => !!x);
      if (!dirs.length) throw new Error("No cell open");
      let err: unknown;
      for (const dir of [...new Set(dirs)]) {
        try {
          return readAttachment(dir, path);
        } catch (e) {
          err = e;
        }
      }
      throw err;
    },
    "chat.stop": (_p, client) => {
      const t = this.turns.shownIn(client.id);
      if (t) t.why ??= ENDED.stopped;
      this.chat.stop(t?.window ?? client.id);
      return null;
    },
    // Claude Code's cards and mode (Qixi Q0015): only the person whose chat it is answers or changes it.
    "chat.permission": ({ id, answer }, client) => {
      if (client.actor.kind !== "human") throw new Error("Only the person answers a permission card");
      this.chat.answer(personOf(client.actor), id, answer, { id: this.chatWindowOf(client).id, since: client.since });
      return null;
    },
    "chat.agent": ({ mode, window }, client) => {
      if (mode !== undefined && !isClaudeCodeMode(mode)) throw new Error('mode is "manual", "acceptEdits", "auto" or "plan"');
      if (mode !== undefined && client.actor.kind !== "human") throw new Error("Only the person changes Claude Code's mode");
      const w = window ? this.clients.get(window) : this.chatWindowOf(client);
      if (!w?.actor || personOf(w.actor) !== personOf(client.actor)) throw new Error("No such chat window of yours");
      const state = this.chat.agentState(w.id, personOf(client.actor), mode);
      if (mode) this.map.changed();
      if (mode && window) this.send(w, { event: "chat", data: { type: "mode", mode } }); // set from the session map: that chat names it (Q0087)
      // Cards of the same chat asked from another window of the person's show here too (the first answer wins).
      const seen = new Set(state.waiting.map((r) => r.id));
      for (const c of this.sameChat(w.id)) for (const r of this.chat.agentState(c.id, personOf(client.actor)).waiting) if (!seen.has(r.id)) (seen.add(r.id), state.waiting.push(r));
      return state;
    },
    "agents.always": ({ remove }, client) => {
      if (remove) {
        if (client.actor.kind !== "human") throw new Error("Only a person removes an always-allowed folder");
        return this.chat.always.remove(personOf(client.actor), remove.folder, remove.scope);
      }
      return this.chat.always.list(personOf(client.actor));
    },
    "chat.commandUsage": ({ used }, client) => {
      // People type commands; an agent's count would say nothing about whether people use them (D0148).
      if (used && client.actor.kind === "human") this.commandUsage.use(used);
      return this.commandUsage.get();
    },
    "chat.reset": (_p, client) => {
      this.turns.left(client.id); // one that another page of theirs asked goes on there
      this.endAnswer(client.id, ENDED.newChat);
      // "New chat" (D0315): a new chat in the window's home, made on its first answer; the old one stays in ☰.
      this.chatCurrent.set(client.id, { id: newChatId(host.now()), fresh: true });
      this.chatConv.delete(client.id);
      return null;
    },
    // Each person's own (D0524): their windows and agents on the cell hear it; the others see it in `people`.
    "selection.set": ({ origin, anchors, board }, client) => {
      smallEnough("selection.set", anchors);
      smallEnough("selection.set", board);
      const od = this.openOf(client);
      if (!od) return null; // no design open on this connection: nothing to select in
      const person = this.personFor(client);
      const sel = anchors.length || board.length ? { connection: client.id, by: client.actor, origin, anchors, board, at: host.now() } : null;
      od.selections.set(person ?? client.actor.id, sel);
      for (const c of this.on(od.design.id)) {
        const theirs = this.personFor(c);
        if (theirs === undefined || person === undefined || samePerson(theirs, person)) this.send(c, { event: "selection", data: sel });
      }
      this.sendPeople(od.design.id);
      return null;
    },
    // The layout editor's picks, for the others only: this person's own windows and agents go on as they did alone.
    "selection.show": ({ parts }, client) => {
      const now = Array.isArray(parts) ? parts.filter((r) => typeof r === "string") : [];
      smallEnough("selection.show", now);
      if (!client.here || JSON.stringify(now) === JSON.stringify(client.picked ?? [])) return null;
      client.picked = now;
      this.sendPeople(client.here);
      return null;
    },
    "selection.get": (_p, client) => this.openOf(client)?.selections.get(this.personFor(client)) ?? null,
    "presence.list": ({ mine }, client) => {
      const id = this.designIdOf(client);
      const person = mine || this.standing(client)?.looks ? this.personFor(client) : undefined;
      return [...this.presence.values()].filter((p) => {
        const c = this.clients.get(p.connection);
        return c && this.designIdOf(c) === id && (person === undefined || (p.actor.kind === "human" && samePerson(p.actor.id, person)));
      });
    },
    "people.list": (_p, client) => {
      // A window with nothing open yet is with nobody: the cell opened last (an agent's fallback) is another window's,
      // and Niulang's page kept that list until someone came or went (batch 43 rs).
      const here = client.here ?? (client.actor.kind === "human" && !client.info.inProcess ? undefined : this.designIdOf(client));
      return here && !this.standing(client)?.looks ? this.peopleHere(here, this.personFor(client)) : [];
    },
    "pointer.set": ({ at }, client) => {
      const place = pointerAt(at);
      if (this.standing(client)?.looks) return null;
      const tell = () => {
        for (const c of this.othersHere(client)) this.send(c, { event: "pointer", data: { person: client.actor.id, at: client.pointer!.at } });
      };
      // At most every POINTER_MS, however fast they come; the newest always arrives.
      if (client.pointer) return void ((client.pointer.at = place), (client.pointer.changed = true)), null;
      if (!this.othersHere(client).length) return null;
      client.pointer = { at: place, changed: false };
      tell();
      const next = () => {
        if (!client.pointer?.changed || !this.clients.has(client.id)) return void delete client.pointer;
        client.pointer.changed = false;
        tell();
        setTimeout(next, POINTER_MS).unref?.();
      };
      setTimeout(next, POINTER_MS).unref?.();
      return null;
    },
    "presence.set": ({ status: said, focus }, client) => {
      const status = typeof said === "string" ? said.slice(0, MAX_TEXT) : undefined;
      smallEnough("presence.set", focus);
      const was = this.presence.get(client.id);
      if (!client.scoped && (was?.status !== status || JSON.stringify(was?.focus ?? []) !== JSON.stringify(focus ?? []))) client.active = Date.now();
      this.presence.set(client.id, {
        connection: client.id,
        actor: client.actor,
        ...(status !== undefined ? { status } : {}),
        ...(focus ? { focus } : {}),
        updatedAt: host.now(),
      });
      this.sendPresence([this.designIdOf(client)]);
      return null;
    },
    // About's buttons (batch 43 a3, a4).
    ...aboutHandlers<Client & { actor: Actor }>({ names: (c) => this.knownNames(c), owner: (c) => this.standing(c)?.level === "owner" }),
    // Who may connect (Q0058): access/handlers.ts.
    ...accessHandlers({
      gate: () => this.gate,
      standing: (c) => this.standing(c),
      connected: () => new Set([...this.clients.values()].flatMap((c) => (c.access?.device ? [c.access.device] : []))),
    }),
    // Whose AI people use (Q0080): ai/.
    ...this.aiMethods(),
    ...safetyHandlers(() => this.safetyHost()),
    ...programHandlers({ gate: () => this.gate, standing: (c) => this.standing(c as Client) }),
    "server.state": () => this.serverPage().state(),
    "server.stop": (p, client) => this.serverPage().handlers(() => (client.actor.kind === "human" ? client.actor.id : client.actor.model))["server.stop"](p, client),
    // The server's backups (Q0065): backups/.
    ...backupHandlers({ gate: () => this.gate, standing: (c) => this.standing(c) }),
    // Modules (D0127): which add-ons are on in this workspace.
    "features.list": (_p, client) => this.featuresFor(client),
    "features.set": ({ id, on, why }, client) => this.features.set(client.actor, String(id), !!on, why),
    "features.decide": ({ id, allow }, client) => this.features.decide(client.actor, id, !!allow),

    // Ink and whiteboards in the knowledge base, with no design open (D0224 §3, D0226).
    "kb.ink.get": (p, c) => this.kbInk["kb.ink.get"](p, c.actor),
    // Every change is told to every window (kbInk, D0349): Niulang's ink and whiteboards read again, so an agent's sketch shows.
    "kb.ink.put": (p, c) => this.kbInkChanged(this.kbInk["kb.ink.put"](p, c.actor), c, { space: p.space, ...(typeof p.ink?.space?.item === "string" ? { item: p.ink.space.item } : {}) }),
    "kb.ink.remove": (p, c) => this.kbInkChanged(this.kbInk["kb.ink.remove"](p, c.actor), c, { space: p.space }),
    "kb.ink.list": (p, c) => this.kbInk["kb.ink.list"](p, c.actor),
    "kb.ink.through": (p, c) => this.kbInkChanged(this.kbInk["kb.ink.through"](p, c.actor), c, { space: p.space }),
    // Strokes across places (Qixi Q0030): every window hears the change and reads them again.
    "kb.ink.across.list": (p, c) => this.kbInk["kb.ink.across.list"](p, c.actor),
    "kb.ink.across.put": (p, c) => this.kbInkChanged(this.kbInk["kb.ink.across.put"](p, c.actor), c, { across: String(p.across?.id ?? "") }),
    "kb.ink.across.remove": (p, c) => this.kbInkChanged(this.kbInk["kb.ink.across.remove"](p, c.actor), c, { across: (p.ids ?? []).join(",") }),
    // "Keep this" (D0460): a quote, ink or a whiteboard becomes knowledge with a cell (the open design's by default).
    "kb.keep": async (p, c) => {
      const ws = this.workspace;
      if (!ws || !isKb(ws)) throw new Error("Keeping needs a knowledge base");
      this.flush();
      const d = this.design;
      const own = d ? designDir(ws, d.id) : undefined;
      const dir = p.item ? join(ws, cellToWrite(ws, p.item).dir) : own ? itemDir(own) : undefined;
      if (!dir) throw new Error("No design is open: say which cell to keep it with (item)");
      return keepThis(ws, dir, p, c.actor);
    },
    "kb.whiteboard.list": (p, c) => this.kbInk["kb.whiteboard.list"](p, c.actor),
    "kb.whiteboard.get": (p, c) => this.kbInk["kb.whiteboard.get"](p, c.actor),
    "kb.whiteboard.put": async (p, c) => {
      const r = await this.kbInk["kb.whiteboard.put"](p, c.actor);
      return this.kbInkChanged(r, c, { whiteboard: r.id, ...(p.item ? { item: p.item } : {}) });
    },
    "kb.whiteboard.rename": (p, c) => this.kbInkChanged(this.kbInk["kb.whiteboard.rename"](p, c.actor), c, { whiteboard: p.id }),
    "kb.whiteboard.remove": (p, c) => this.kbInkChanged(this.kbInk["kb.whiteboard.remove"](p, c.actor), c, { whiteboard: p.id }),
    // Where this caller's show / draw tools go (D0349): the window its chat is in, never a design open elsewhere.
    "window.target": (p, c) => this.windowTarget(c, p?.window),

    // Host add-ons' agent tools (D0225): listed for the chat and the MCP bridge, run here as the caller.
    "addons.tools": (_p, client) => {
      const on = this.hostOn();
      return {
        ...(this.wordsAlone(client) ? { words: true as const } : {}),
        tools: on.flatMap((a) => a.tools.map((t) => ({ name: t.name, description: t.description, module: t.module ?? a.manifest.id, inputSchema: toolJsonSchema(t) }))),
        prompts: on.flatMap((a) => (a.prompt ? [{ module: a.manifest.id, text: a.prompt }] : [])),
      };
    },
    "addons.tool.run": async ({ name: called, args: given }, client) => {
      // An old tool or argument name (D0472) runs as the new one; the answer says so.
      const { name, old } = resolveToolName(called);
      const t = this.hostOn().flatMap((a) => a.tools).find((x) => x.name === name);
      if (!t) return { text: `Error: no tool named ${name}${this.hostAddons.some((a) => a.tools.some((x) => x.name === name)) ? " while its add-on is off (see list_features)" : ""}`, isError: true };
      const { args, renamed } = renameOldArgs(name, given);
      const note = renameNote(old, name, renamed);
      const parsed = t.input.safeParse(args ?? {});
      if (!parsed.success) return { text: `Error: invalid arguments for ${name}: ${parsed.error.message}`, isError: true };
      const ctx: ToolContext = {
        call: (m, p) => this.invoke(client, m, p) as never,
        project: async () => this.as(client, () => this.engine?.state),
      };
      const at = parsed.data as { cell?: unknown; item?: unknown }, cell = at.cell ?? at.item, fresh = typeof cell === "string" && client.actor.kind === "agent" && !this.cellsNow().some((c) => c.id === cell);
      try {
        const out = await t.run(parsed.data as never, ctx);
        const text = (typeof out === "string" ? out : out.text) + (fresh ? this.showMade(client, cell) : "");
        return { text: note ? `${note}\n${text}` : text, isError: false }; // host add-ons' tools return words (pictures: D0308 core tools only)
      } catch (e) {
        return { text: `Error: ${(e as Error).message}`, isError: true };
      }
    },
  };

  /**
   * Add-ons' handler factories, by module id (D0127): each is called only
   * while its add-on is on, so an add-on that is off has no handlers (and the
   * lab bench no state, connections or simulated instruments).
   */
  /** The fault libraries of cells without a folder (D0117). */
  private readonly faultsKept = new FaultsKept();
  private addonFactories: Record<string, () => Record<string, unknown>> = {
    // The system level (D0114): blocks for boards and the netlist one layer up.
    system: () => systemHandlers({
      workspace: () => this.workspace,
      engine: () => this.requireEngine(),
      openDir: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
      flush: () => this.flush(),
      dispatch: async (commands, why, client) => this.handlers.dispatch({ commands, why }, client as Client & { actor: Actor }) as { created: string[] },
    }),
    // The fault library (D0117): generated from the open design, kept next to it as knowledge.
    faults: () => faultsHandlers({
      kept: this.faultsKept,
      engine: () => this.requireEngine(),
      workspace: () => this.workspace,
      dir: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
      designId: () => this.design?.id,
      item: () => {
        const d = this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined;
        return d ? relKey(this.workspace!, d) : undefined;
      },
      ngspice: faultSolver,
      changed: () => this.design && this.toDesign(this.design.id, "faults", { designId: this.design.id }),
      filesChanged: () => this.design && this.toDesign(this.design.id, "files", { designId: this.design.id }),
      pads: () => this.faultPads(),
    }),
    // The resistance, inductance and capacitance of the layout's copper (D0535).
    parasitics: () => parasiticsHandlers({
      layout: () => this.layoutEd.layout(),
      rev: () => `${this.design?.id}#${this.layoutEd.rev()}`,
      poursStale: () => poursStale(this.layoutEd.layout(), this.design?.id),
      folder: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
      jobs: () => this.jobs,
      changed: () => this.design && this.toDesign(this.design.id, "parasitics", { designId: this.design.id }),
    }),
    // Technician answers (Qixi Q0039, batch 37 H4): templates rendered by code, a cache in knowledge/derived/answers/,
    // the question log in production/; translation on the fly with the configured model (a power feature).
    answers: () => answersHandlers({
      engine: () => this.requireEngine(),
      dir: () => (this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined),
      library: async () => (await this.addon["faults.library"]?.({}, { actor: { kind: "human", id: "answers" } } as never))?.library,
      cases: async () => {
        const list = this.addon["diagnosis.list"];
        const d = this.workspace && this.design ? designDir(this.workspace, this.design.id) : undefined;
        if (!list || !d) return [];
        try {
          const all = await list({ item: relKey(this.workspace!, d) }, { actor: { kind: "human", id: "answers" } } as never);
          return all.filter((x) => x.confirmed).map((x) => ({ unit: x.unit, id: x.id, ...(x.confirmed!.row ? { row: x.confirmed!.row } : {}), repaired: x.confirmed!.repaired }));
        } catch {
          return [];
        }
      },
      translate: async (words, lang) => {
        // A model's work on the owner's account (Q0058): the answer comes in its own language for the others.
        if (!this.ownersCall()) throw new Error("translating uses the server admin's AI model, so only they can ask for it");
        const c = this.context.getStore(), asks = c && "actor" in c && c.actor ? personOf(c.actor) : "answers", ai = this.chat.computer();
        const look = this.chat.verifier(asks, undefined, c && "access" in c ? this.mayStart(c, ai) : ai);
        return { words: parseTranslation(await this.chat.secondLook(look, translatePrompt(words, lang), TRANSLATE_SYSTEM)), model: look.actor.model };
      },
      changed: () => this.design && this.toDesign(this.design.id, "answers", { designId: this.design.id }),
      filesChanged: () => this.design && this.toDesign(this.design.id, "files", { designId: this.design.id }),
    }),
    // The lab bench (D0116).
    lab: () => ({ ...this.labState().handlers(), ...this.deskLab().handlers() }),
    rooms: () => {
      const h = this.sharedRooms().handlers();
      return { ...h, ...this.ownCalls().over(h), ...this.ownCalls().handlers(), ...this.sharedTasks().handlers() };
    },
    // Board and assembly records (D0115).
    units: () => unitsHandlers({
      workspace: () => this.workspace,
      open: () => (this.engine && this.design ? { project: this.engine.state, ...(this.workspace && designDir(this.workspace, this.design.id) ? { dir: designDir(this.workspace, this.design.id)! } : {}) } : undefined),
      makeFolder: () => void (this.workspace && this.design && this.folderFor(this.design)),
      flush: () => this.flush(),
      changed: (serial) => this.broadcast("units", { serial }),
      image: (id) => sentTo(this.chat.image(id), this.askingPerson())?.image,
    }),
    // Bring-up runs and differential diagnosis on units (D0121). The instrument steps reach the lab bench only while it is on
    // (the registry's `needs` refuses them otherwise), so the lab's handlers are looked up at call time.
    bringup: () => diagnosisHandlers({
      workspace: () => this.workspace,
      open: () => (this.engine && this.design ? { project: this.engine.state, ...(this.workspace && designDir(this.workspace, this.design.id) ? { dir: designDir(this.workspace, this.design.id)! } : {}) } : undefined),
      flush: () => this.flush(),
      lab: new Proxy({}, {
        get: (_t, k) => {
          const h = (this.addon as Record<string | symbol, unknown>)[k];
          if (!h) throw new Error(featureOff("lab", String(k)));
          return h;
        },
      }) as never,
      approve: (actor, instrument, action, summary) => this.labState().approve(actor, instrument, action, summary),
      showProbe: async (red, black, instrument, expected, conditions, note, client) => {
        const anchor = (t: string) => {
          const a = this.handlers["query.resolve"]({ target: t }, client as never) as { anchors: { type: string }[] };
          const x = a.anchors[0];
          if (!x || (x.type !== "pin" && x.type !== "net")) throw new Error(`can't probe ${t}`);
          return { anchor: x };
        };
        const args = { red: anchor(red), ...(black ? { black: anchor(black) } : {}), instrument, conditions, note, ...(expected ? { expected } : {}) };
        await this.handlers.dispatch({ commands: [{ type: "probe.show", args }] as never, why: note }, client as never);
      },
      changed: (serial, id, kind) => this.broadcast("diagnosis", { serial, id, kind }),
    }),
  };
}

const featureOff = (id: string, what: string) => featureOffMessage(moduleById(id)!, what);

/**
 * KiCad's main program on this machine, for "open in KiCad" (D0338): `kicad` on the PATH (Linux, Windows), else
 * the macOS app's. Looked up once.
 */
let kicadAppPath: string | null | undefined;
function kicadApp(): string | undefined {
  if (kicadAppPath !== undefined) return kicadAppPath ?? undefined;
  kicadAppPath = null;
  const mac = "/Applications/KiCad/KiCad.app/Contents/MacOS/kicad";
  if (process.platform === "darwin" && existsSync(mac)) return (kicadAppPath = mac);
  try {
    const found = execFileSync(process.platform === "win32" ? "where" : "which", ["kicad"], { stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).toString().split(/\r?\n/)[0]?.trim();
    if (found) kicadAppPath = found;
  } catch {
    // not installed
  }
  return kicadAppPath ?? undefined;
}
