/**
 * Session methods for the Knowledge wiki (Qixi Q0043, batch 38 b6), merged into protocol.ts `Methods`. Additive in
 * zhinu/v3 (new methods only; no format changes: the wiki is derived, never stored, and its talk posts are b7's
 * `talk` / `talk-reply` records in `talk.jsonl`).
 *
 * A cell is named by `dir` (its folder from the knowledge base's top: `projects/ecc83/ecc83-ladder`,
 * `libraries/parts/GL55-GL56`) or `cell` (its id); with neither, the open cell. The same methods serve both apps'
 * Knowledge windows and agents (`wiki_page`, `wiki_talk`).
 */
import type { WikiHistoryRow, WikiInfoRecord, WikiNavEntry, WikiPage, WikiTalkPost } from "@zhinu/kb";

export type {
  WikiAct, WikiBlock, WikiCircuit, WikiCurve, WikiFault, WikiHistoryRow, WikiInfoRecord, WikiInfoRow, WikiInfobox, WikiInline, WikiItem, WikiNavEntry, WikiPage, WikiPill, WikiRegister, WikiTalkPost, WikiValues,
} from "@zhinu/kb";

/** A page's newer blocks in the older kinds, for who reads text (Qixi Q0597). */
export { plainBlocks } from "@zhinu/kb";
/** Whether a page is in the Datasheet window; any other is in Knowledge. */
export { inDatasheet } from "@zhinu/kb";

/** The cell and the page of its Knowledge wiki that a file is shown as: a part's datasheet, registers and errata (Qixi Q0597). `path`: from the knowledge base's top. */
export function chapterOfFile(path: string): { dir: string; page: string } | undefined {
  const m = /^(.+)\/(?:views\/datasheet\/(datasheet|registers)|knowledge\/(errata))\.jsonl$/.exec(path);
  return m ? { dir: m[1]!, page: (m[2] ?? m[3])! } : undefined;
}

export type WikiTab = "page" | "talk" | "history" | "info";

export interface WikiCellRef {
  /** The cell's folder from the knowledge base's top. */
  dir?: string;
  /** The cell's id (a project cell's, or `lib:<library>/<name>`). */
  cell?: string;
}

export interface WikiResult {
  /** The cell's folder (from the knowledge base's top) and name. */
  dir: string;
  name: string;
  kind: "project" | "library" | "testbench";
  /** Whether the cell is the one open in this session (its schematic is the one Show highlights on). */
  open: boolean;
  nav: WikiNavEntry[];
  page: WikiPage;
  talk?: WikiTalkPost[];
  history?: WikiHistoryRow[];
  info?: { records: WikiInfoRecord[]; summary: string };
  /** Search hits, when `search` was given. */
  hits?: { key: string; title: string; line?: string }[];
  /** How long the page (with its infobox) took to build, ms: the lookup, not the reading of files (Q0043's measure). */
  ms: number;
  /** How long reading the cell's files took when they had changed (0: from the cache). */
  readMs: number;
}

export interface WikiMethods {
  /** A page of a cell's Knowledge wiki (`page`: `home`, an index, or a subject key), with its Talk, History or Page information (`tab`). */
  "knowledge.wiki": { params: WikiCellRef & { page?: string; tab?: WikiTab; search?: string }; result: WikiResult };
  /**
   * Post on a page's Talk (`page`: its key): a new topic (`text`, optional `title`, `record`: the record on the page it
   * points at), or a reply to `topic` (a topic's id, or an automatic post's `auto:…` id); `resolves` closes the topic.
   * Written as `talk` / `talk-reply` records in the cell's `knowledge/talk.jsonl` (b7), in the caller's name.
   */
  "knowledge.talk": { params: WikiCellRef & { page: string; text: string; title?: string; topic?: string; record?: string; resolves?: boolean }; result: { id: string; message: string } };
  /** Restore a record to a version from History (`history`: the history line's id): a new change in the caller's name; nothing is erased. */
  "knowledge.restore": { params: WikiCellRef & { history: string; why?: string }; result: { record: string; message: string } };
  /** Write the wiki as Markdown pages with relative links into `knowledge/derived/wiki/` (a rebuildable cache). */
  "knowledge.wikiExport": { params: WikiCellRef; result: { dir: string; files: number } };
}
