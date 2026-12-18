/**
 * The Niulang e2e server (batch 9, Niulang D0018): Niulang's Vite server with Zhinü's session and the Niulang
 * add-on attached, over a throwaway copy of fixtures/niulang/ecc83-kb (the specs write: interface.add,
 * ref.name, ref.rename, ink, whiteboards, chat), with its own Zhinü config folder (the chat model a spec
 * configures never touches Ben's). P8's interface is dropped from the good assembly in the copy, so the spec
 * has a hole to propose an interface for. NIULANG_E2E_PORT is the port.
 */
import { spawn } from "node:child_process";
import { decodeView3d, encodeView3d } from "../../../packages/kb/src/view-3d.ts";
import { existsSync, cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_KB } from "../../../packages/kb-niulang/src/server.ts";
import { e2eTmp } from "../run-tmp.ts";

// The specs were written for Manual mode (D0041); auto.spec.ts switches to Auto (D0380) with the chat's chip.
process.env.ZHINU_AGENT_EDITS ??= "propose";
// Inside the run's temp folder (run-tmp.ts), removed when the run ends.
const tmp = e2eTmp("niulang-");
const root = join(tmp, "ecc83-kb");
cpSync(DEFAULT_KB, root, { recursive: true });
// The interfaces are lines of the assembly cell's knowledge.jsonl (Qixi Q0012): P8's line dropped.
// (roles.jsonl when the fixture is already split by kind, Qixi Q0042; the server splits knowledge.jsonl on start.)
const ifs0 = join(root, "projects/ecc83-pp/ecc83-in-enclosure/knowledge/knowledge.jsonl");
const ifs = existsSync(ifs0) ? ifs0 : join(root, "projects/ecc83-pp/ecc83-in-enclosure/knowledge/roles.jsonl");
writeFileSync(ifs, readFileSync(ifs, "utf8").split("\n").filter((l) => !l.includes('"id":"if-ecc83-in-enclosure-p8"')).join("\n"));

// Draw to mate (mates.spec.ts, Niulang D0041): the good assembly copied as "ecc83-loose", its board lifted 40 mm (above the walls),
// moved 8 / −6 mm and turned 10°, so the spec mates it in from scratch.
{
  const from = join(root, "projects/ecc83-pp/ecc83-in-enclosure"), to = join(root, "projects/ecc83-pp/ecc83-loose");
  cpSync(from, to, { recursive: true });
  // The cell's identity is its README's front matter (Qixi Q0008).
  writeFileSync(join(to, "README.md"), readFileSync(join(to, "README.md"), "utf8").replace(/^id: .*$/m, "id: ecc83-loose").replace(/^title: .*$/m, "title: ECC83 board, not placed yet"));
  // The assembly view's one file (e18, Niulang 0226): its assembly node, read and written by the shared codec.
  const asmFile = join(to, "views/assembly/assembly.jsonl");
  const asm = Object.values(decodeView3d(asmFile, readFileSync(asmFile, "utf8")).nodes).find((n) => n.kind === "assembly") as { id: string; instances: { id: string; transform: { translate: [number, number, number]; rotate: number[] } }[] } & Record<string, unknown>;
  asm.id = "asm-ecc83-loose";
  const b = asm.instances.find((i: { id: string }) => i.id === "board")!;
  const [x, y, z] = b.transform.translate;
  b.transform = { translate: [x + 8, y - 6, z + 40], rotate: [0, 0, Math.sin(Math.PI / 36), Math.cos(Math.PI / 36)] };
  writeFileSync(asmFile, encodeView3d(asmFile, [asm]).text);
  // Interfaces are about items, not one assembly (Niulang D0008), so the good assembly's apply here too: no copy.
  rmSync(join(to, "knowledge"), { recursive: true, force: true });
}

// Direct edits (direct-edit.spec.ts, Niulang D0049–D0051): its own copy of the enclosure, "ecc83-enclosure-direct",
// as the spec pushes the lid's top, deletes Standoff 1 and cuts a hole. On the enclosure itself those edits broke the
// specs after it on this one server (draw-model's lid at z 72, mates' Standoff 1), and app.spec.ts's ref name
// ("Lid outer face") renamed its push/pull (batch 12 merge). Ids and the item's title are renamed; bodies keep theirs.
{
  const from = join(root, "projects/ecc83-pp/ecc83-enclosure"), to = join(root, "projects/ecc83-pp/ecc83-enclosure-direct");
  cpSync(from, to, { recursive: true });
  // The view's 3d.jsonl and the imported STEPs' sidecars too (kbSchemaVersion 7, e18).
  for (const dir of [to, join(to, "views", "3d"), join(to, "views", "3d", "imported")]) {
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json") || x.endsWith(".jsonl") || x === "README.md")) {
      const text = readFileSync(join(dir, f), "utf8").replaceAll("ecc83-enclosure", "ecc83-enclosure-direct");
      writeFileSync(join(dir, f), dir === to && f === "README.md" ? text.replace(/^title: ECC83 enclosure$/m, "title: ECC83 enclosure (direct edits)") : text);
    }
  }
}

const port = process.env.NIULANG_E2E_PORT ?? "5203";
// Where the workspace is, for specs that put a few files of their own in it and take them out again (clash.spec.ts).
writeFileSync(join(tmpdir(), `niulang-e2e-root-${port}`), root);
const child = spawn("pnpm", ["exec", "vite", "--port", port, "--strictPort"], {
  cwd: join(import.meta.dirname, "../../../apps/niulang"),
  stdio: "inherit",
  env: { ...process.env, ZHINU_KB: root, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: process.env.ZHINU_FEATURES ?? "all", ZHINU_CLAUDE_BIN: process.env.ZHINU_CLAUDE_BIN ?? join(import.meta.dirname, "../../../packages/mcp/test/fake-claude.mjs") }, // never a real Claude Code (Qixi Q0015)
});
console.log(`Niulang e2e: session over ${root} on port ${port}`);
const stop = () => child.kill("SIGTERM");
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
