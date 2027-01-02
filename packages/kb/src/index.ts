/**
 * @zhinu/kb: the knowledge base engine (D0108, D0109).
 *
 * Belongs to no tool: it imports nothing from the editor packages (checked by
 * tests/portability). Portable (D0019): the host lists and reads the files.
 */
export * from "./types.ts";
export { buildIndex, isIgnored, mergeHints, type BuildOptions } from "./build.ts";
export { extractFile, isPlotViewPath, implicitId, normAbout, titleFromAbout, parseTarget, isReadme, folderSubject, canonSubject } from "./extract.ts";
export { resolve, targetKey, outgoing, incoming, aboutGrouped, summarize, sortFindings, type Target, type Summary, type Unseen } from "./query.ts";
export { hashText, relativePath, own, dict } from "./util.ts";
export { readKbConfig, newerKbText, unreadableKbText, KB_CONFIG_PATH, newKbFiles, NEW_KB_STEPS } from "./config.ts";
export { KB_GUIDE } from "./guide.ts";
export { parseOwnership, globToRegExp, matchesHome, rulesFor, ownershipFindings, OWNERSHIP_PATH } from "./ownership.ts";
export { LIBRARY_HOMES, homesWithLibraries, withLibraryHomes, withCellHomes, type LibraryHomesEdit } from "./ownership-homes.ts";
export { DRAWING_KIND, DRAWING_HOMES, DRAWING_OWNER, withDrawingHome, type DrawingHomeEdit } from "./drawing-home.ts";
export { FRONT_MATTER } from "./front-matter.ts";
export { planWrite, prepareNode, parseFrontMatter, rawFrontMatter, newFindings, adviceFor, fixLinksInText, type WriteRequest, type Writer, type WritePlan } from "./write.ts";
export { PROJECTS_DIR, LEGACY_ITEMS_DIR, PROJECT_FILE, projectId, projectSlug, projectOfPath, planProjects, projectNode, rewriteItemPaths, rewriteOwnershipHomes, PROJECT_OWNERSHIP_RULE, PROJECTS_README, type ProjectNode, type LegacyItem, type PlannedProject } from "./projects.ts";
export { ROOT_LAYOUT_KB_VERSION, LIBRARIES_DIR, TECHNOLOGIES_DIR, PRODUCTION_DIR, UNITS_DIR, LEGACY_UNITS_DIR, CHAT_DIR, CHAT_CHATS_DIR, CHAT_INK_DIR, CHAT_WHITEBOARDS_DIR, CHAT_TRASH_DIR, CHAT_ATTACHMENTS_DIR, CHAT_LAYOUT_PROPOSALS_DIR, CHAT_INDEX_PATH, CHAT_INDEX_VERSION, CHAT_INDEX_V3, CHAT_LAYOUT_KB_VERSION, BACKUPS_DIR, DEFAULT_KB_NAME, rewriteUnitsPaths, addKeptKinds, PRODUCTION_README, LIBRARIES_README, withCellWords, CHAT_README } from "./layout.ts";
export {
  CELL_EXT, CELL_EXT_KB_VERSION, cellFolderOf, cellNameOf, cellKeyOf, cellDirOfPath, isCellDir, hasCellExt, bareCellPath, CELL_LAYOUT_KB_VERSION, JSONL_KB_VERSION, SIM_VIEW_KB_VERSION, BREADBOARD_VIEW, SIMULATION_VIEW, OLD_SIMULATION_VIEW, MODELS_VIEW, MODEL_ENTRY_FILE, MODELS_VIEW_KB_VERSION, OLD_SIM_MODELS_DIR, OLD_LIBRARY_MODEL_FILE, CELL_README, CELL_TABLE, CONFIG_VIEW, CONFIG_VIEW_FILE, CONFIG_VIEW_KB_VERSION, DATASHEET_VIEW, DATASHEET_VIEW_FILE, DATASHEET_VIEW_KB_VERSION, DATASHEET_RECORDS_KB_VERSION, INK_COMMENTS_KB_VERSION, SHEET_NOTES_KB_VERSION, LIBRARY_HOMES_KB_VERSION, DRAWING_VIEW_KB_VERSION, LIBRARY_STEP_KB_VERSION, libraryCellStepFile, libraryCellNiulangStepFile, WHITEBOARD_VIEW_KB_VERSION, ONE_KNOWLEDGE_HOME_KB_VERSION, WHITEBOARD_VIEW, WHITEBOARD_VIEW_DIR, OLD_LIBRARY_MODELS_DIR, OLD_DATASHEETS_DIR, PILOT_DATASHEET_DIR, VIEWS_DIR, KNOWLEDGE_DIR, HISTORY_DIR, RELEASES_DIR, DERIVED_DIR, IMPORTED_DIR, CELL_PRODUCTION_DIR, LEGACY_CELL_JSON, LEGACY_ITEM_JSON,
  LEGACY_HARDWARE_DIR, LEGACY_MECHANICAL_DIR, KB_LOCAL_DIR, KB_INDEX_DIR, KB_METRICS_DIR, KB_BACKUPS_DIR, KB_TRASH_DIR, KB_MIGRATIONS_DIR, KB_LOCAL_CELLS, LEGACY_KB_LOCAL, cellPaths, viewOfPath,
  legacyCellTarget, designFilePlace, designFilePlaceBeforeV19, designKeyOfCellPath, designPathOfCellPath, cellOfDesignDir, frontMatterText, CELL_README_SCHEMA_VERSION, cellReadmeText, readCellReadme, PROJECT_README, readProjectReadme, cellFacts, legacyViews, viewsAgreeWithKind, folderSlug, isAbsolutePath, LOCAL_EXPLORER_ROOTS_FILE, splitMachineRoots,
  absolutePathsIn, KB_GITIGNORE, KB_GITIGNORE_LINES, mergeGitignore, isLeftoverCopy, type ViewPaths, type CellPaths, type LegacyCellFacts, type CellMeta, type CellFacts,
} from "./cell-paths.ts";
export { ZHINU_PART_START, ZHINU_PART_END, KB_AGENTS_PART, withZhinuPart, OLD_AGENTS, PROJECTS_README_V6, PROJECTS_README_V22, rewriteOwnershipV6, OLD_PROJECTS_READMES } from "./kb-files.ts";
export { VIEW_KINDS, VIEW_NAMES, isViewName, listedViewFolders, viewWord, type TreeViewKind, type ViewKind, type ViewName } from "./view-kinds.ts";
export { LIBRARY_V5, libraryCellViews, LIBRARY_RESERVED, OWN_PARTS_LIBRARY, OLD_OWN_PARTS_LIBRARY, libraryCellFolder, libraryCellFiles, libraryCellId, libraryCellToFiles, libraryCellFromFiles, libraryReadmeText, readLibraryReadmeMeta, libraryCellDirs, libraryFilesV4toV5, LibraryLayoutError, KB_LOCAL_LIBRARIES, type LocalLibraryPaths, type LibraryFileMap, KICAD_MODEL_ENTRY, MODEL_FILE_RE, isPlainName, modelEntryDocId, simPinsMap, kicadModelEntry, modelOfKicadEntry, modelEntriesOf } from "./library-layout.ts";
export { TECHNOLOGY_FILE, TECHNOLOGY_README, KB_LOCAL_TECHNOLOGIES, OLD_TECHNOLOGY_SUFFIX, technologyReadmeText, readTechnologyReadme, technologyPaths, SHIPPED_TECHNOLOGY_PINS, SHIPPED_TECHNOLOGY_DESCRIPTIONS, type TechnologyReadmeMeta, type TechnologyPin } from "./technology-layout.ts";
export {
  readJsonl, writeJsonl, canonicalLine, isCanonicalJsonl, omitDefaults, fillDefaults, jsonEqual, JsonlError, PROV_ORDER, CONFLICT_ORDER, HISTORY_SPEC, GENERIC_JSONL_SPEC, SCHEMATIC_JSONL_SPEC, JSONL_FORMATS, registerJsonlFormat, jsonlSpecFor,
  setOwn, historySecond, historyMonthFile, historyId, appendHistory, appendHistoryMany, readHistory, mergeHistory, conflictId, HEADER_SUBJECT, mergeJsonl, jsonlConflicts, resolveJsonlConflict,
  QIXI_MERGE_FILES, HISTORY_MONTH_PATTERN, KB_GITATTRIBUTES_LINES, KB_GITATTRIBUTES, mergeGitattributes,
  type JsonValue, type JsonlObject, type JsonlDoc, type JsonlSpec, type HistoryEntry, type ConflictField, type JsonlConflict, type JsonlMergeResult,
} from "./jsonl.ts";
export { THREE_D_FILE, ASSEMBLY_VIEW_FILE, THREE_D_VIEW_SCHEMA_VERSION, ASSEMBLY_VIEW_SCHEMA_VERSION, VIEW_3D_UNIT, THREE_D_SOURCES, ASSEMBLY_SOURCES, BUILDS_FILE, THREE_D_SPEC, ASSEMBLY_SPEC, encode3d, decode3d, encodeAssembly, decodeAssembly, encodeView3d, decodeView3d, isView3dFile, view3dFileFor, instanceLineId, provToLine, provFromLine, stableOrders, upgradeAssemblyText, type DecodedView, type ViewNode } from "./view-3d.ts";
export {
  KNOWLEDGE_SCHEMA_VERSION, KNOWLEDGE_SCHEMA_VERSION_UNPLACED, KNOWLEDGE_FILE, KNOWLEDGE_HEADER_KIND, KNOWLEDGE_DECISIONS_DIR, VOCABULARY_PATH, VOCABULARY_SCHEMA_VERSION, NODE_STATUSES, KNOWLEDGE_JSONL_SPEC, VOCABULARY_JSONL_SPEC,
  readKnowledgeFile, writeKnowledgeFile, upsertKnowledge, KnowledgeFormatError, partSubject, pinSubject, netSubject, parsePinKey, subjectKind, reanchorNet, doubtApplies, doubtsOf, shortNodeId,
  DEFAULT_VOCABULARY, vocabularyText, readVocabulary, mergedVocabulary, unknownKinds, provToKnowledgeLine, provFromKnowledgeLine, nodeToKnowledgeLine, nodeFromKnowledgeLine,
  type NodeStatus, type AboutSubject, type NodeLink, type NodePart, type StatusEvent, type KnowledgeNode, type KnowledgeFile, type VocabularyWord,
} from "./knowledge.ts";
export {
  KNOWLEDGE_FILES, KNOWLEDGE_OTHER_FILE, LEGACY_KNOWLEDGE_FILE, KNOWLEDGE_BY_KIND_KB_VERSION, KNOWLEDGE_HISTORY_DIR, KNOWLEDGE_FILE_WARN_RECORDS, KNOWLEDGE_KIND_FILE, KNOWLEDGE_CHANGES, KNOWLEDGE_PATH_RE,
  knowledgeFileOf, knowledgeWritePath, isKnowledgeKindFile, isKnowledgeFileName, isKnowledgePath, readKnowledgeTexts, splitKnowledge, combinedKnowledgeText, splitKnowledgeText,
  diffKnowledge, knowledgeHistoryEntry, expectedToProbe, agentKnowledgeRefusal, historyTime, knowledgeChangeOf, readKnowledgeHistory, recordVersions, knowledgeLayoutFindings,
  type KnowledgeFileName, type ProbeSource, type ProbeField, type KnowledgeChange, type KnowledgeChangeKind, type KnowledgeLayoutFinding,
} from "./knowledge-files.ts";
export { cellOfLine, addCell, chatCellsOf, folderOfCellId, touches, entryToV4, type CellFolderOf, type ChatCellRef, type ChatLineWhere } from "./chat-index.ts";
export { TESTBENCHES_KB_VERSION, TESTBENCH_FOR, TESTBENCH_TESTS, TESTBENCH_FITS, TESTBENCH_SLOT, FORMER_PATHS, formerPathsOf, TESTBENCHES_DIR, TESTBENCHES_PATH, RESERVED_LIBRARY_NAMES, TESTBENCHES_README_KIND, TESTBENCHES_README_META, TESTBENCHES_README_BODY, LIBRARIES_README_TESTBENCHES_PART, withTestbenchesPart, testbenchFor, testbenchTests, testbenchFits, testbenchSlot, parseFits, fitsMatch, benchTakes, benchFolderName, testbenchPlaceProblem, inTestbenchesFolder, hasTestbenchMeta, isTestbench, type TestbenchFits, type SlotCandidate } from "./testbench.ts";
export {
  CHAPTERS, PART_CLASSES, TOPICS, chapterOf, registerChapters, chapterStates, classToday, partClassOf, compareClass, baseUnit, numbersOf, nearest, CHAPTER_OF_QUANTITY,
  type ChapterId, type ChapterState, type PartClass as DatasheetPartClass, type MainValue, type ComparedRow, type ComparedValue, type ColumnOf,
} from "./part-classes.ts";
export { PRINTED_FIELDS, DATASHEET_RECORDS_SCHEMA_VERSION, DATASHEET_RECORDS_FILE, DATASHEET_DATA_DIR, DATASHEET_SOURCE_DIR, FAMILY_CSV, ORDERING_CSV, MODEL_NOT_REPORTED, RECORD_KINDS, ISSUE_TYPES, INVENTORY_TAKEN, INVENTORY_WHAT, TIMING_COLUMNS, DIMENSION_COLUMNS, TABLE_LAYOUTS, KEPT, OF, notInRegisters, type TableLayout, MISFIT_LACKS, FIGURE_BOUNDS, type DsSecondReading, POINTS_READ, recordProblem, parseDatasheetRecords, recordLine, datasheetRecordsText, agentBy, csvColumn, csvHeader, parseCsv, csvText, csvValues, isDataFile, familyHasContent, familyToRecords, familyFromRecords, familyVariantNames, emptyHeader, spliceFamilyRecords, trimReadmeFm, readmeFieldsFromHeader, type DsPrinted, type DsMatched, type DsRecordBy, type DsFrom, type DsSource, type DsHeader, type DsRecordKind, type DsRecord, type DsProblem, type DsParsed, type CsvColumn, type CsvTable, type FamilyJson } from "./datasheet-records.ts";
export { LIBRARY_FAMILY_BY } from "./library-layout.ts";
// Registers in SVD's words (Qixi Q0594) and errata (Q0595): proposed, on trial.
export * from "./registers.ts";
export * from "./errata.ts";
export * from "./used-in.ts";
// The Knowledge wiki (Qixi Q0043, batch 38 b6): pages derived from a cell's knowledge folder, never stored.
export {
  wikiIndex, wikiNav, wikiPage, wikiTalk, wikiHistory, wikiInfo, wikiSearch, wikiExport, wikiMarkdown, wikiExportPath, indexItems, indexCount, probeReading, recordTitle, recordPageKey, linkText, authorOf, byModel, verdictsOf, levelOf, WIKI_INDEXES, WIKI_TABLE_INDEXES,
  type WikiSource, type WikiNetlist, type WikiMade, type WikiModel, type WikiLive, type WikiExperience, type WikiIndex, type WikiIndexKey, type WikiPage, type WikiBlock, type WikiInline, type WikiItem, type WikiAct, type WikiPill, type WikiInfobox, type WikiInfoRow, type WikiNavEntry, type WikiTalkPost, type WikiHistoryRow, type WikiInfoRecord, type WikiVerdict, type ProbeReading,
} from "./wiki.ts";
export { inDatasheet, WIKI_CHAPTERS, plainBlocks, wikiChapters, type WikiAxis, type WikiChapter, type WikiChapterFiles, type WikiCircuit, type WikiCurve, type WikiFault, type WikiOnBoard, type WikiRegister, type WikiValueRow, type WikiValues } from "./wiki-chapters.ts";
export { CIRCUIT_DRAWINGS, type CircuitDrawing, type PartCircuit, partCircuit, SHOWS_FIELD, showsTarget } from "./part-circuits.ts";
