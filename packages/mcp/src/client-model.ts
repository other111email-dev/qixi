/**
 * Which model the MCP client is running, when the client itself can tell us (batch 38 b5, Qixi Q0046).
 *
 * What clients send (checked 2026-12-15, findings in docs/batch-38-reports/b5.md): the MCP handshake carries only
 * `clientInfo` (name, title, version, …) and capabilities, never a model (MCP schema, `InitializeRequest`; SDK 1.32.2
 * `types.js`); `sampling/createMessage` answers do name a model, but neither Claude Code (2.1.335 advertises only
 * `roots` and `elicitation`) nor Claude Desktop offers sampling to a stdio server. Claude Code, though, starts each MCP
 * server with `CLAUDE_CODE_SESSION_ID` in its environment, sends `_meta["claudecode/toolUseId"]` with every tools/call,
 * and writes the session's transcript to `<config>/projects/<project>/<session id>.jsonl`, where the assistant message
 * holding that tool_use records `message.model`. That line is read: the model that made *this* call, per call (a
 * `/model` switch mid-session is followed).
 *
 * Read-only and narrow: the session id must be a UUID and the tool-use id `toolu_…` (no path parts from outside), the
 * transcript a regular file (a link is not followed), only the file's tail is read, only lines naming that tool-use
 * id are parsed, and only the `model` field is kept, never any text of the conversation. The value must look like a
 * model id (`modelIdOrUndefined`); anything else (`<synthetic>`, a missing line) is "not known", never a guess.
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { agentModelFromEnv } from "@zhinu/core";

/** The id-shape check the bridges already use for ZHINU_AGENT_MODEL (no ARNs, no sentences). */
export function modelIdOrUndefined(m: unknown): string | undefined {
  return typeof m === "string" ? agentModelFromEnv({ ZHINU_AGENT_MODEL: m }) : undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOOL_USE = /^toolu_[A-Za-z0-9_-]{6,80}$/;
/** How much of the transcript's end is read: the assistant message of a running tool call is among the last lines. */
const TAIL = 4 * 1024 * 1024;
/** A subagent's transcript (`<session>/subagents/agent-<id>.jsonl`), and how many of the newest are looked at. */
const SUBAGENT = /^agent-[A-Za-z0-9_-]{1,80}\.jsonl$/;
const SUBAGENTS_LOOKED_AT = 8;

export interface TranscriptLookup {
  env: Record<string, string | undefined>;
  /** `_meta["claudecode/toolUseId"]` of the tools/call request. */
  toolUseId: unknown;
  /** For tests: where Claude Code keeps its files (default `$CLAUDE_CONFIG_DIR`, else `~/.claude`). */
  configDir?: string;
}

/** Finds `<config>/projects/*\/<session>.jsonl` once per session id; undefined until it exists. */
const found = new Map<string, string>();
function transcriptPath(configDir: string, session: string): string | undefined {
  const key = `${configDir}\u0000${session}`;
  const hit = found.get(key);
  if (hit) return hit;
  const projects = join(configDir, "projects");
  let dirs: string[];
  try {
    dirs = readdirSync(projects);
  } catch {
    return undefined;
  }
  for (const d of dirs) {
    const p = join(projects, d, `${session}.jsonl`);
    try {
      // Neither the project folder nor the transcript may be a link (fixABV: a linked project folder was followed).
      if (lstatSync(join(projects, d)).isDirectory() && lstatSync(p).isFile()) {
        found.set(key, p);
        return p;
      }
    } catch {
      /* not in this project folder */
    }
  }
  return undefined;
}

/**
 * The last `TAIL` bytes of a regular file, as text (a first partial line is dropped by the caller's JSON.parse). Opened
 * with O_NOFOLLOW and O_NONBLOCK and checked again on the open descriptor, so a link or a FIFO swapped in after the
 * `lstat` is neither followed nor waited on (fixABV).
 */
function tail(path: string): string | undefined {
  let fd: number | undefined;
  try {
    if (!lstatSync(path).isFile()) return undefined; // never through a link
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
    fd = openSync(path, flags);
    const st = fstatSync(fd);
    if (!st.isFile()) return undefined;
    const size = st.size;
    const len = Math.min(size, TAIL);
    const buf = Buffer.alloc(len);
    const n = readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8", 0, n);
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * The model on the assistant line holding tool_use `id`, in `text` (a transcript's tail). `found` says whether the
 * call's line was there at all (its model may still be unusable, e.g. `<synthetic>`, and then it stays unknown).
 */
function modelInText(text: string, id: string): { found: boolean; model?: string } {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes(id)) continue;
    let rec: { type?: unknown; message?: { model?: unknown; content?: unknown } };
    try {
      rec = JSON.parse(line);
    } catch {
      continue; // the cut first line, or a line being written
    }
    if (rec.type !== "assistant" || !Array.isArray(rec.message?.content)) continue;
    const mine = (rec.message.content as { type?: unknown; id?: unknown }[]).some((c) => c?.type === "tool_use" && c.id === id);
    if (mine) {
      const model = modelIdOrUndefined(rec.message.model);
      return model ? { found: true, model } : { found: true };
    }
  }
  return { found: false };
}

/**
 * The newest subagent transcripts of a session (fixABV): a subagent's tool calls go through the same bridge (same
 * CLAUDE_CODE_SESSION_ID) but are written to `<session>/subagents/agent-<id>.jsonl`, often by another model; without
 * these its calls were recorded under the main session's last model. Only names of that shape, only regular files in a
 * real (not linked) folder, the newest few.
 */
function subagentTranscripts(mainPath: string): string[] {
  const session = mainPath.slice(0, -".jsonl".length);
  const dir = join(session, "subagents");
  try {
    if (!lstatSync(session).isDirectory() || !lstatSync(dir).isDirectory()) return [];
    const files: { p: string; t: number }[] = [];
    for (const n of readdirSync(dir)) {
      if (!SUBAGENT.test(n)) continue;
      const p = join(dir, n);
      try {
        const st = lstatSync(p);
        if (st.isFile()) files.push({ p, t: st.mtimeMs });
      } catch {
        /* gone meanwhile */
      }
    }
    return files.sort((a, b) => b.t - a.t).slice(0, SUBAGENTS_LOOKED_AT).map((f) => f.p);
  } catch {
    return [];
  }
}

/** The model of the assistant message that made this tool call, from Claude Code's transcript; undefined when not known. */
export function claudeCodeModelOnce(o: TranscriptLookup): string | undefined {
  const session = o.env["CLAUDE_CODE_SESSION_ID"]?.trim();
  if (!session || !UUID.test(session) || typeof o.toolUseId !== "string" || !TOOL_USE.test(o.toolUseId)) return undefined;
  const configDir = o.configDir ?? (o.env["CLAUDE_CONFIG_DIR"]?.trim() || join(homedir(), ".claude"));
  const path = transcriptPath(configDir, session);
  if (!path) return undefined;
  for (const p of [path, ...subagentTranscripts(path)]) {
    const text = tail(p);
    if (!text) continue;
    const r = modelInText(text, o.toolUseId);
    if (r.found) return r.model;
  }
  return undefined;
}

/**
 * As `claudeCodeModelOnce`, trying a few times over about a second: Claude Code writes the assistant message before it
 * runs the tool (seen in every transcript checked), but the write could land a moment after the call reaches us.
 */
export async function claudeCodeModel(o: TranscriptLookup & { tries?: number; waitMs?: number }): Promise<string | undefined> {
  const session = o.env["CLAUDE_CODE_SESSION_ID"]?.trim();
  if (!session || !UUID.test(session) || typeof o.toolUseId !== "string" || !TOOL_USE.test(o.toolUseId)) return undefined; // not Claude Code: no wait
  const configDir = o.configDir ?? (o.env["CLAUDE_CONFIG_DIR"]?.trim() || join(homedir(), ".claude"));
  if (!transcriptPath(configDir, session)) return undefined; // no transcript where we look: don't make every call wait
  const tries = o.tries ?? 5;
  for (let i = 0; i < tries; i++) {
    const m = claudeCodeModelOnce(o);
    if (m) return m;
    if (i < tries - 1) await new Promise((r) => setTimeout(r, o.waitMs ?? 200));
  }
  return undefined;
}
