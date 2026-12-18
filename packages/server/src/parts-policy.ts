/**
 * The parts policy on the host (D0243): `<workspace>/_kb/parts-policy.json`,
 * D0238's default when there is none, and the section of the workspace's
 * `AGENTS.md` that explains it to agents (kept in step on every change,
 * between `<!-- zhinu:parts-policy -->` markers; the rest of the file is the
 * person's). Only people change it: it decides what agents do.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Actor, actorLabel, changePartsPolicy, DEFAULT_PARTS_POLICY, parsePartsPolicy, type PartsPolicyChange, PARTS_POLICY_FILE, type PartsPolicyState, partsPolicyAgentsNote, withPartsPolicyNote } from "@zhinu/core";


export function readPartsPolicy(ws: string | undefined): PartsPolicyState {
  const file = ws ? join(ws, PARTS_POLICY_FILE) : undefined;
  if (file && existsSync(file)) {
    try {
      const policy = parsePartsPolicy(JSON.parse(readFileSync(file, "utf8")));
      return { policy, source: "kb", file: PARTS_POLICY_FILE, agentsNote: partsPolicyAgentsNote(policy) };
    } catch (e) {
      return { policy: DEFAULT_PARTS_POLICY, source: "default", file: PARTS_POLICY_FILE, problem: `${PARTS_POLICY_FILE} ignored: ${(e as Error).message}`, agentsNote: partsPolicyAgentsNote(DEFAULT_PARTS_POLICY) };
    }
  }
  return { policy: DEFAULT_PARTS_POLICY, source: "default", agentsNote: partsPolicyAgentsNote(DEFAULT_PARTS_POLICY) };
}

const atomic = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
};

/** Change the policy (people only), save it, and bring the workspace AGENTS.md's section up to date. */
export async function storePartsPolicy(ws: string | undefined, change: PartsPolicyChange, actor: Actor): Promise<PartsPolicyState & { message: string }> {
  if (actor.kind !== "human") throw new Error("Only a person changes the parts policy (D0243): it decides what agents do. Say what you'd change and why, and ask them.");
  if (!ws) throw new Error("The parts policy is kept in the knowledge base; this server has none");
  const cur = readPartsPolicy(ws).policy;
  const next = changePartsPolicy(cur, change, actorLabel(actor));
  atomic(join(ws, PARTS_POLICY_FILE), `${JSON.stringify(next, null, 2)}\n`);
  const agents = join(ws, "AGENTS.md");
  atomic(agents, withPartsPolicyNote(existsSync(agents) ? readFileSync(agents, "utf8") : undefined, next));
  const order = (a: "symbol" | "footprint" | "model") => next[a].order.join(" → ");
  return { ...readPartsPolicy(ws), message: `Parts policy saved (${PARTS_POLICY_FILE}, and its section in AGENTS.md): symbol ${order("symbol")}; footprint ${order("footprint")}; model ${order("model")}.` };
}
