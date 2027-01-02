/**
 * Live session server. Runs either inside the web app's dev server (one
 * process for UI + session) or on its own (`zhinu serve`), for agents and
 * scripts without a UI.
 */
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { join, relative, sep } from "node:path";
import type { Duplex } from "node:stream";
import { type WebSocket, WebSocketServer } from "ws";
import type { DesignRoots } from "./designs.ts";
import { Session } from "./session.ts";
import { listDesigns } from "./designs.ts";
import { defaultKb, designDir, migrateLegacy, migrateToKb } from "./workspace.ts";
import { cellNameOf, cellOfDesignDir } from "@zhinu/kb";
import { migrateCellFiles, migrateChatIndexV4, migrateChatLayout, migrateKbV6, migrateKbV7, migrateKbV8, migrateKbV9, migrateKbV10, migrateKbV11, migrateKbV12, migrateKbV13, migrateKbV14, migrateKbV15, migrateKbV16, migrateKbV17, migrateKbV18, migrateKbV19, migrateKbV20, migrateKbV21, migrateKbV22, migrateRootLayout, migrateToProjects } from "@zhinu/kb-host";
import { NewerKbError, refuseNewerKb, UnreadableKbError } from "@zhinu/kb-host/newer";
import { installLayoutFootprintSource } from "./layout-store.ts";
import { migrateLibraryFolders, migrationLine } from "./library-migrate.ts";
import { undoSwap } from "./project-copy/swap.ts";
import type { SecretBox } from "./parts/keys.ts";
import { type Access, Gate } from "./access/gate.ts";
import { Notices, type NoticeSink } from "./notices/notices.ts";
import { memorySocket } from "./memory.ts";
import { type Actor, connectSession, type JoinOptions, type SessionClient } from "@zhinu/core";
import { Limits } from "./access/limits.ts";
import { isLocal } from "./access/local.ts";
import { sharedKbPath } from "./access/methods.ts";
import type { ServerMode } from "./access/server-mode.ts";
import { boxState, NO_BOX, simulationsOnServer } from "./sim/box.ts";
import { genericModelDir, kicadSymbolDir } from "./sim/handlers.ts";
import { startLan } from "./lan.ts";

export type { SecretBox } from "./parts/keys.ts";
export { PartSearchHost } from "./parts/host.ts";

import type { HostAddon } from "./host-addon.ts";

/** Who is calling `/mcp`: a key's id, its person, and what the gate knows of it. */
export interface McpProgram {
  key: string;
  person: string;
  userAgent: string;
  access: Access;
  /** The AI on a person's own computer: shown few tools (Q0360). */
  few?: boolean;
}

/** Answers `/mcp`; each call works in the session through `connect`. */
export type ServeMcp = (o: { connect(caller: McpProgram, actor: Actor, join?: JoinOptions): Promise<SessionClient> }) => {
  handle(req: IncomingMessage, res: ServerResponse, caller: McpProgram): Promise<void>;
  end(gone: (key: string) => boolean): void;
  close(): void;
};

/** Host options: `secretBox` is the OS keychain (desktop app) for distributor keys (D0101). */
export interface HostOptions {
  secretBox?: SecretBox;
  /** Add-ons from the host (D0224 §1, D0225): gated, listed and turned on and off like the built-in ones. */
  addons?: HostAddon[];
  /** The workspace (a knowledge base folder); default $ZHINU_KB, the person's setting, an existing ~/Desktop/Qixi, an existing ~/Desktop/Zhinu Designs (its name before), or ~/Documents/Qixi (D0040, D0459, Q0004). */
  workspace?: string;
  /**
   * Everyone signs in, this computer's own pages and programs too (Q0058): the installed Qixi, and a Qixi others reach
   * through a proxy. Default: $QIXI_SIGN_IN=1. Off: this computer is the owner without signing in, as in a source checkout.
   */
  signIn?: boolean;
  /** A gate made by the host (tests: its own list of people). */
  gate?: Gate;
  /**
   * The tools for programs of people's own at `/mcp` (Q0081), loaded with the first one: `@zhinu/mcp/http`'s `mcpHttp`,
   * handed in by the program that starts the server (the MCP package's tests need this one, so this one can't need it).
   * Without it a program's key opens nothing.
   */
  mcp?: () => Promise<ServeMcp>;
  /** Behind a front (Q0112): where notifications are told (Q0260). Default: this process sends them itself. */
  notices?: NoticeSink;
  /** Server mode (Q0059), its settings checked already: only the Qixi server (apps/qixi) runs as one. */
  server?: ServerMode;
}

export { defaultRoots, listDesigns, type DesignRoots, type DesignSource } from "./designs.ts";
export { Session } from "./session.ts";
export type { AddonHost, ArmsAddon, HostAddon, HostAddonContext, HostAddonHandler, ResultAt, ResultPlaces } from "./host-addon.ts";
export { diagnosisHandlers, planText, stepText, type DiagnosisHost } from "./diagnosis.ts";
export { LabHostState } from "./lab.ts";
export { handleApi, serveApp } from "./http.ts";
export { startLan } from "./lan.ts";
export { fromLoopback, isLocal, localHost, localOrigin } from "./access/local.ts";
export { Gate, mayReadKbFile, requestAccess } from "./access/gate.ts";
export { APP_POLICY, pagesPolicy } from "./access/page.ts";
export { AccessStore } from "./access/store.ts";
export { gitUserName } from "./git-user.ts";
export { addonFiles, FeaturesHost, INSTALLED_FEATURES, resolveFeatures, setInstalledDefaultFeatures, storeFeature, userFeaturesFile, workspaceFeaturesFile } from "./features.ts";
export { defaultKb, kbChoice, rememberKb, designDir, migrateToKb, readProjectDir, knowledgeDir } from "./workspace.ts";
export { readLayoutPath, readLayoutView, writeLayoutView, hasLayout, kicadFootprintCell, installLayoutFootprintSource } from "./layout-store.ts";
export { migrateLibraryFolders, migrationLine, type LibraryMigration } from "./library-migrate.ts";

export { NewerKbError, UnreadableKbError };

export const RPC_PATH = "/rpc";

/** Serve the session on an existing HTTP server's WebSocket upgrades at /rpc. */
export function attachSession(http: Server, roots: DesignRoots, opts: HostOptions = {}): Session {
  // Asked for by the environment, but this program doesn't do it: never serve as if it were on.
  if (!opts.server && !["", "0", undefined].includes(process.env["QIXI_SERVER"])) throw new Error("QIXI_SERVER=1 is for the Qixi server (node apps/qixi/src/main.ts): this program can't run as one (Q0059)");
  const workspace = opts.workspace ?? defaultKb();
  refuseNewerKb(workspace); // before anything is written there (Q0111)
  // Saved designs from the old hidden location move into the visible workspace, once (D0040).
  const moved = migrateLegacy(workspace, (id) => {
    const d = listDesigns(roots).find((x) => x.id === id);
    return d ? { name: d.root.replace(/\.kicad_sch$/, "").split("/").pop()!, from: join(d.dir, d.root) } : undefined;
  });
  for (const m of moved) console.log(`Zhinü: moved saved design ${m}`);
  // A project file that was being taken in when the server stopped: undone, before anything reads the folder (Qixi Q0063).
  try {
    const undone = undoSwap(workspace);
    if (undone) console.log(`Zhinü: ${undone}`);
  } catch (e) {
    console.error(`Zhinü: a project file was being taken in when Qixi stopped, and undoing it failed: ${(e as Error).message}`);
  }
  // The workspace becomes a knowledge base, once (D0108); originals kept in .zhinu-before-kb/.
  try {
    for (const m of migrateToKb(workspace)) console.log(`Zhinü: knowledge base layout: ${m}`);
  } catch (e) {
    console.error(`Zhinü: couldn't change the workspace to the knowledge base layout: ${(e as Error).message}`);
  }
  // Items move into projects, once (D0364, kbSchemaVersion 2); the untouched products/ is kept in _kb/backups/.
  try {
    const m = migrateToProjects(workspace);
    if (!m.already) console.log(`Zhinü: projects: ${m.projects.length} project(s), ${m.moved.length} item(s) moved, ${m.rewritten.length} file(s) updated${m.record ? ` (${m.record})` : ""}`);
  } catch (e) {
    console.error(`Zhinü: couldn't move the workspace's items into projects: ${(e as Error).message}`);
  }
  // The root layout, once (D0459, D0460, kbSchemaVersion 3): units/ → production/units/, ink and whiteboards → chat/,
  // backups → _kb/backups/. The folder itself stays where it is.
  try {
    const m = migrateRootLayout(workspace);
    if (!m.already) console.log(`Zhinü: root layout: ${m.resumed ? "finished an interrupted run, " : ""}${m.moved.length} moved, ${m.rewritten.length} file(s) updated${m.record ? ` (${m.record})` : ""}`);
    if (m.clashes.length) console.warn(`Zhinü: root layout: left where they are (name taken at the new place): ${m.clashes.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't change the workspace to the root layout: ${(e as Error).message}`);
  }
  // Cell files, once (D0467, kbSchemaVersion 4): item.json → cell.json with its fields named cell; nothing else moves.
  try {
    const m = migrateCellFiles(workspace);
    if (!m.already) console.log(`Zhinü: cell files: ${m.renamed.length} item.json → cell.json${m.rewritten.length ? `, ${m.rewritten.join(", ")} updated` : ""}${m.record ? ` (${m.record})` : ""}`);
    if (m.clashes.length) console.warn(`Zhinü: cell files: left as they are (an item.json beside a different cell.json): ${m.clashes.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't rename the cell files: ${(e as Error).message}`);
  }
  // Each cell's chats and whiteboards into chat/, once (D0468, kbSchemaVersion 5); after the root layout, which makes chat/.
  try {
    const m = migrateChatLayout(workspace);
    if (!m.already) console.log(`Zhinü: chat layout: ${m.resumed ? "finished an interrupted run, " : ""}${Object.values(m.chats).reduce((a, b) => a + b, 0)} chat(s) and ${Object.values(m.whiteboards).reduce((a, b) => a + b, 0)} whiteboard(s) moved into chat/${m.record ? ` (${m.record})` : ""}`);
    if (m.left.length) console.warn(`Zhinü: chat layout: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't move the cells' chats and whiteboards into chat/: ${(e as Error).message}`);
  }
  // The chat index v4, once (Qixi Q0019): a chat belongs to no cell; each entry lists the cells it touched. No file moves.
  try {
    // A line's design id to its cell's folder (`demo/ecc83` → `ecc83-pp`): a v3 chat's lines on its cell join that cell.
    const folderOf = (id: string) => {
      const dir = designDir(workspace, id);
      const cell = dir ? cellOfDesignDir(relative(workspace, dir).split(sep).join("/")) : undefined;
      return cell ? cellNameOf(cell) || undefined : undefined;
    };
    const m = migrateChatIndexV4(workspace, { folderOf });
    if (!m.already) console.log(`Zhinü: chat index v4: ${m.note ?? `${m.entries} chat(s) now list the cells they touched (index kept in ${m.backup})`}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the chat index to v4: ${(e as Error).message}`);
  }
  // Batch 27 night A, once (Qixi Q0005, Q0006, Q0008; kbSchemaVersion 6): _kb/local/, project slugs, the cell layout
  // (views/<view>/, README front matter), units with their cells, project READMEs, .gitignore and AGENTS.md.
  try {
    const m = migrateKbV6(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v6: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v6: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v6: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v6: ${(e as Error).message}`);
  }
  // Batch 27 night B, once (Qixi Q0011; kbSchemaVersion 7): .gitattributes, the view and knowledge files as .jsonl
  // (F1–F4 add their steps to V7_STEPS).
  try {
    installLayoutFootprintSource(); // F2 (e17): the layout step compares footprint copies with KiCad's library
    const m = migrateKbV7(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v7: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v7: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v7: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v7: ${(e as Error).message}`);
  }
  // Batch 31, once (Qixi Q0016; kbSchemaVersion 8): views/spice → views/simulation, the one run shape (V8_STEPS).
  try {
    const m = migrateKbV8(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v8: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v8: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v8: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v8: ${(e as Error).message}`);
  }
  // Batch 32, once (Qixi Q0020; kbSchemaVersion 9): model entries in views/models/<entry>/ of every cell (V9_STEPS).
  try {
    const m = migrateKbV9(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v9: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v9: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v9: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v9: ${(e as Error).message}`);
  }
  // Batch 32 g9, once (Qixi Q0021; kbSchemaVersion 10): table.jsonl → the config view, Niulang's configurations as its configs (V10_STEPS).
  try {
    const m = migrateKbV10(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v10: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v10: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v10: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v10: ${(e as Error).message}`);
  }
  // Batch 33 m1, once (Qixi Q0023; kbSchemaVersion 11): common/datasheets/ and the pilot's <cell>/datasheet/ → views/datasheet/ (V11_STEPS).
  try {
    const m = migrateKbV11(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v11: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v11: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v11: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v11: ${(e as Error).message}`);
  }
  // Batch 33 m2, once (Qixi Q0024; kbSchemaVersion 12): a cell's ink → chat/ink/, comments.json → knowledge nodes (V12_STEPS).
  try {
    const m = migrateKbV12(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v12: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v12: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v12: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v12: ${(e as Error).message}`);
  }
  // Batch 33 m3, once (Qixi Q0026; kbSchemaVersion 13): sheet text → note knowledge nodes shown on their page (V13_STEPS).
  try {
    const m = migrateKbV13(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v13: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v13: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v13: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v13: ${(e as Error).message}`);
  }
  // Batch 34 k2, once (Qixi Q0027; kbSchemaVersion 14): _kb/ownership.md gives library cells the homes project cells have.
  try {
    const m = migrateKbV14(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v14: ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v14: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v14: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v14: ${(e as Error).message}`);
  }
  // Batch 34 d2, once (Niulang 0231; kbSchemaVersion 15): a cell's drawings move into its own Drawing view, views/drawing/.
  try {
    const m = migrateKbV15(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v15: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v15: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v15: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v15: ${(e as Error).message}`);
  }
  // Batch 35 v1, once (Niulang 0234; kbSchemaVersion 16): a library cell's stored STEP into the cell, views/3d/imported/.
  try {
    const m = migrateKbV16(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v16: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v16: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v16: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v16: ${(e as Error).message}`);
  }
  // Batch 35 t8, once (Qixi Q0031; kbSchemaVersion 17): whiteboards into their cells' views/whiteboard/.
  try {
    const m = migrateKbV17(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v17: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v17: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v17: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v17: ${(e as Error).message}`);
  }
  // Batch 37 X1, once (Qixi Q0036; kbSchemaVersion 18): the datasheet as records; family.json and table.jsonl dissolved.
  try {
    const m = migrateKbV18(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v18: ${m.converted.length} datasheet view(s), ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v18: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v18: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v18: ${(e as Error).message}`);
  }
  // Batch 37 H1, once (Qixi Q0037; kbSchemaVersion 19): one knowledge home per cell. After X1's v18 step above.
  try {
    const m = migrateKbV19(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v19: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v19: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v19: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v19: ${(e as Error).message}`);
  }
  // Batch 38 b7, once (Qixi Q0042; kbSchemaVersion 20): the knowledge folder by kind, probes, knowledge history. After v19.
  try {
    const m = migrateKbV20(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v20: ${m.moved.length} moved, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v20: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v20: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v20: ${(e as Error).message}`);
  }
  // Batch 38 b10, once (Qixi Q0045; kbSchemaVersion 21): library benches into one libraries/testbenches/. After v20.
  try {
    const m = migrateKbV21(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v21: ${m.benches.length} bench(es) into libraries/testbenches/, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v21: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v21: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v21: ${(e as Error).message}`);
  }
  // Qixi Q0577, Q0578, once (kbSchemaVersion 22): a cell's folder name ends in .cell. After v21.
  try {
    const m = migrateKbV22(workspace);
    if (!m.already) console.log(`Zhinü: knowledge base v22: ${m.moved.length} cell folder(s) renamed to end in .cell, ${new Set(m.rewritten).size} file(s) written${m.record ? ` (${m.record})` : ""}`);
    for (const n of m.notes) console.log(`Zhinü: knowledge base v22: ${n}`);
    if (m.left.length) console.warn(`Zhinü: knowledge base v22: left where they are: ${m.left.join(", ")}`);
  } catch (e) {
    console.error(`Zhinü: couldn't bring the knowledge base to v22: ${(e as Error).message}`);
  }
  // Library folders to library format v2 (D0368), once per folder; designs migrate when opened.
  for (const m of migrateLibraryFolders(workspace)) if (m.written || m.error) console.log(`Zhinü: libraries: ${migrationLine(m)}`);
  // Who may connect (Q0058): in front of every request and upgrade of this server, pages and Vite's included.
  if (opts.server && opts.gate && opts.gate.server !== opts.server) throw new Error("A server's gate has to know it is one (Q0059)");
  const gate = opts.gate ?? new Gate(opts.server ? { ...(opts.signIn === undefined ? {} : { signIn: opts.signIn }), server: opts.server } : { signIn: opts.signIn ?? process.env["QIXI_SIGN_IN"] === "1" });
  if (!opts.notices) gate.notices ??= new Notices({ dir: gate.store.dir, store: gate.store, origin: gate.server?.origin });
  gate.guard(http);
  const limits = opts.server ? new Limits(opts.server.limits, workspace) : undefined;
  // Simulations only in their sandbox (Q0095): tried now, so its state is known and said before anyone asks.
  if (opts.server) {
    simulationsOnServer({ kb: workspace, libraries: () => [kicadSymbolDir(), genericModelDir()], shared: sharedKbPath });
    void boxState(true).then((b) => console.log(b.works ? "Qixi: simulations run in a sandbox (bubblewrap)" : `Qixi: ${NO_BOX(b.why)}`));
  }
  const session = new Session(roots, {
    workspace,
    gate,
    notices: opts.notices ?? gate.notices!.of(),
    ...(limits ? { limits } : {}),
    ...(opts.secretBox ? { parts: { secretBox: opts.secretBox } } : {}),
    ...(opts.addons?.length ? { addons: opts.addons } : {}),
    rpcUrl: () => {
      const a = http.address() as AddressInfo | null;
      return a && typeof a === "object" ? `ws://localhost:${a.port}${RPC_PATH}` : undefined;
    },
  });
  // Programs of people's own (Q0081): MCP at /mcp, with the key the gate checked. Loaded with the first one.
  if (gate.signIn && opts.mcp) {
    const serveMcp = opts.mcp;
    const load = () => serveMcp().then((mcpHttp) => mcpHttp({
      connect: (caller, actor, join) => connectSession("", actor, memorySocket((ws) => session.connect(ws, { userAgent: caller.userAgent, access: caller.access })), 15_000, { kind: "mcp" }, join),
    }));
    let mcp: ReturnType<typeof load> | undefined;
    gate.programs = (req, res, access) => {
      const person = gate.standing(access)?.person ?? "";
      session.came(access);
      (mcp ??= load()).then((m) => {
        m.end((key) => !gate.standing({ via: "key", device: key }));
        return m.handle(req, res, { key: access.device!, person, userAgent: String(req.headers["user-agent"] ?? ""), access, few: gate.store.isComputer(access.device!) });
      }).catch((e: Error) => {
        console.error(`Qixi: /mcp: ${e.message}`);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    };
    http.on("close", () => void mcp?.then((m) => m.close()));
  }
  // An outside agent that waits to be called (Q0124): with a token for only that.
  gate.watching = (_req, res, token) => session.watching(res, token);
  // A person's own computer, whose AI answers in their chat (Q0270).
  gate.computers = (req, res, link, path) => void session.connected.handle(req, res, link, path);
  // Compression per connection (F28, Q0054): none from this computer (it would only cost CPU), permessage-deflate for
  // connections from other machines (a phone paired on the LAN, later a remote server), small messages left as they are.
  const wssLocal = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  const wssRemote = new WebSocketServer({ noServer: true, perMessageDeflate: deflateOptions() });
  // Server mode: a non-owner's message is refused in words when it is over their limit (session.ts), and cut off at
  // twice that, before it is all in memory.
  const wssLimited = limits && new WebSocketServer({ noServer: true, perMessageDeflate: deflateOptions(), maxPayload: 2 * limits.settings.uploadBytes });
  const alive = opts.server ? keepAlive([wssLocal, wssRemote, wssLimited!], PING_MS, (ws) => console.log(`Qixi: ${new Date().toISOString()} a page didn't answer, its connection is ended: ${session.whoIsOn(ws)}`)) : undefined;
  http.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (new URL(req.url ?? "/", "http://localhost").pathname !== RPC_PATH) return; // e.g. Vite's own HMR socket
    // The gate let it through (Q0058), and says who it is.
    const access = gate.accessOf(req);
    if (!access) return void socket.destroy();
    const wss = wssLimited && gate.standing(access)?.level !== "owner" ? wssLimited : wsCompress(req) ? wssRemote : wssLocal;
    wss.handleUpgrade(req, socket, head, (ws) => {
      // A broken or oversized frame: ws closes the connection itself. Unheard, the error would end the whole server.
      ws.on("error", () => undefined);
      session.connect(ws, { userAgent: String(req.headers["user-agent"] ?? ""), access });
    });
  });
  // Phones on the Wi-Fi (D0145): HTTPS on the LAN, only when asked for; for every program that serves the session.
  if (process.env["ZHINU_LAN"] === "1") {
    const start = () => {
      const lan = startLan(http, Number(process.env["ZHINU_LAN_PORT"] || (http.address() as AddressInfo).port + 1000), gate);
      http.once("close", () => lan.close());
    };
    if (http.listening) start();
    else http.once("listening", start);
  }
  // Don't lose the last second of changes when the server stops.
  http.on("close", () => {
    gate.close();
    clearInterval(alive);
    session.flush();
    session.close();
  });
  process.once("SIGINT", () => {
    session.flush();
    session.close();
    process.exit(130);
  });
  process.once("SIGTERM", () => {
    session.flush();
    session.close();
    process.exit(143);
  });
  return session;
}

/** Half of nginx's default proxy_read_timeout (60 s), after which it cuts a WebSocket nobody spoke on. */
const PING_MS = 30_000;

/**
 * Behind a proxy (Q0059): a ping to every page. One that didn't answer the last is gone (a phone that left the Wi-Fi)
 * and is closed, so it doesn't count as one of its person's connections for hours; the traffic keeps the others open.
 */
export function keepAlive(servers: WebSocketServer[], every = PING_MS, gone?: (ws: WebSocket) => void): NodeJS.Timeout {
  const asked = new WeakSet<WebSocket>();
  const t = setInterval(() => {
    for (const s of servers)
      for (const ws of s.clients) {
        if (asked.has(ws)) {
          gone?.(ws);
          ws.terminate();
          continue;
        }
        asked.add(ws);
        ws.once("pong", () => asked.delete(ws));
        ws.ping();
      }
  }, every);
  t.unref();
  return t;
}

/**
 * Whether a WebSocket is offered permessage-deflate (F28, Q0054). $QIXI_WS_DEFLATE: "on" (every connection), "off"
 * (none), else "auto" (the default): only connections from another machine. On this computer the bytes cross no
 * network, and compressing them costs the server's one thread CPU (measured in batch 41's s2 report).
 */
export function wsCompress(req: IncomingMessage, mode: string | undefined = process.env["QIXI_WS_DEFLATE"]): boolean {
  if (mode === "on") return true;
  if (mode === "off") return false;
  return !isLocal(req);
}

/**
 * `ws`'s permessage-deflate settings for the connections that use it: `ws`'s defaults (zlib's default level, context
 * takeover) with `threshold` DEFLATE_THRESHOLD. Measured on the recorded replies of real opens (batch 41 s2 report):
 * 83–94% fewer bytes (Niulang ecc83-enclosure 357 → 61 KB, parts-tps-24-360w 1,797 → 108 KB, Zhinü 135 → 22 KB) for
 * 7–31 ms of CPU per open.
 */
export function deflateOptions(): { threshold: number } {
  return { threshold: DEFLATE_THRESHOLD };
}

/**
 * Bytes under which a message is sent as it is. Measured: half of a Niulang open's 56 messages are under 1 KB, and
 * leaving them uncompressed cost 3 KB of the 61 KB sent (83% saved instead of 84%) for a third less compression work.
 */
export const DEFLATE_THRESHOLD = 1024;

/** Standalone server (no UI). */
export function serve(port: number, roots: DesignRoots, opts: HostOptions = {}): Promise<Server> {
  const http = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("Zhinü session server. Connect a WebSocket to /rpc.\n");
  });
  attachSession(http, roots, opts);
  return new Promise((resolve) => http.listen(port, "127.0.0.1", () => resolve(http)));
}
export { editCellHeadless } from "./cell-edit.ts";
export { isInside, toKey, relKey } from "@zhinu/kb-host";
