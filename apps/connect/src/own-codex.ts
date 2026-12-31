/**
 * Takes Qixi out of the settings of the person's own Codex, where an earlier version (0.2.0) put it on a yes. None is put in any more (Qixi Q0330): that
 * Codex has a shell and no wall, and would read what others write in Qixi. By Codex's own commands (`codex mcp`, read in 0.180.0's
 * codex-rs/cli/src/mcp_cmd.rs), as when the person types them: so nothing of what a server says is in the command.
 */
import { execFile } from "node:child_process";
import { readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { findProgram, type Host } from "./agent.ts";
import { codexFolder } from "./codex.ts";
import { holdPlaces } from "./placeholders.ts";

const NAME = "qixi", NOTE = "own-codex.json";

/** Nobody of ours is in Codex's folder meanwhile: a new settings file takes the old one's name, and with it a cover would be gone. */
async function codexSays(host: Host, args: string[]): Promise<string | undefined> {
  const at = findProgram("codex", host)?.path;
  if (!at) return undefined;
  const hold = await holdPlaces(realpathSync(codexFolder(host)), join(host.own, "ai/codex"), {}, []);
  try {
    return await new Promise((r) => execFile(at, ["mcp", ...args], { timeout: 60_000, maxBuffer: 10_000_000, encoding: "utf8", env: { ...process.env, ...(host.standIn && { HOME: host.home, CODEX_HOME: codexFolder(host) }) } }, (e, out) => r(e ? undefined : out)));
  } finally {
    await hold.release();
  }
}
/** The command that Codex has under our name; null: none, undefined: it doesn't say. */
async function has(host: Host): Promise<string[] | null | undefined> {
  try {
    const list = JSON.parse((await codexSays(host, ["list", "--json"])) ?? "") as { name?: unknown; transport?: { type?: unknown; command?: unknown; args?: unknown } }[];
    const q = list.find((x) => x.name === NAME);
    if (!q) return null;
    return q.transport?.type === "stdio" && Array.isArray(q.transport.args) ? [String(q.transport.command), ...q.transport.args.map(String)] : [];
  } catch {
    return undefined;
  }
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function noted(host: Host): string[] | undefined {
  try {
    const c = (JSON.parse(readFileSync(join(host.own, NOTE), "utf8")) as { command?: unknown }).command;
    return Array.isArray(c) ? c.map(String) : undefined;
  } catch {
    return undefined;
  }
}
/** Only what was put there from here. True: nothing of it is left. */
export async function takeOutOfCodex(host: Host): Promise<boolean> {
  const mine = noted(host);
  if (!mine) return true;
  const now = await has(host).catch(() => undefined);
  if (now && same(now, mine)) {
    await codexSays(host, ["remove", NAME]);
    if (await has(host)) return false;
  } else if (now === undefined) return !findProgram("codex", host);
  rmSync(join(host.own, NOTE), { force: true });
  return true;
}
