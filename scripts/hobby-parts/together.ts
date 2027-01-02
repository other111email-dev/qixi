/**
 * The hobby parts plugged together, for a picture of them all (batch 45 H), in the throwaway knowledge base only:
 *   node scripts/hobby-parts/together.ts --port 6250 --kb <the throwaway folder>
 * Makes the assembly with Niulang's own command, then writes each part's place in its file by the parts' connect.json.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { libraryCellDir } from "../../packages/kb-host/src/index.ts";
import { type Connect, session } from "./kit.ts";

const args = process.argv.slice(2), opt = (k: string) => { const i = args.indexOf(`--${k}`); return i < 0 ? undefined : args[i + 1]; };
const kb = opt("kb"), port = Number(opt("port") ?? 6250), ID = "hobby-together";
if (!kb?.startsWith("/tmp/") || !existsSync(join(kb, "_kb"))) throw new Error("--kb: a throwaway knowledge base folder under /tmp");
const points = (name: string) => (JSON.parse(readFileSync(join(libraryCellDir(join(kb, "libraries", "shared"), name), "views", "3d", "connect.json"), "utf8")) as Connect).points;
const holes = points("Breadboard");
/** A part, the breadboard hole its first point goes in, and how far it is turned about z (degrees). */
const parts: [string, string, string, number][] = [["LED-5mm", "A", "c3", 0], ["LED-3mm", "A", "c8", 0], ["Resistor-axial", "1", "a11", 0], ["Capacitor-radial-6mm", "1", "h4", 0], ["Button-6mm", "1", "e13", 90], ["Pot-9mm", "1", "g20", 0]];
const s = await session(port);
const find = () => execFileSync("find", [kb, "-path", `*${ID}/views/assembly/assembly.jsonl`], { encoding: "utf8" }).trim();
if (!find()) await s.call("niulang.assembly.create", { title: "Hobby parts together", id: ID, parts: ["Uno-R3-board", "Breadboard", ...parts.map((p) => p[0])].map((n) => ({ item: `shared-${n.toLowerCase()}` })) });
const file = find();
const at = (name: string): { translate: number[]; rotate: number[] } => {
  if (name === "Uno-R3-board") return { translate: [0, 0, 0], rotate: [0, 0, 0, 1] };
  if (name === "Breadboard") return { translate: [0, -66, 0], rotate: [0, 0, 0, 1] };
  const [, p, hole, deg] = parts.find((x) => x[0] === name)!, h = holes[hole]!.at, q = points(name)[p]!.at, a = (deg * Math.PI) / 180;
  return { translate: [h[0] - q[0] * Math.cos(a) + q[1] * Math.sin(a), h[1] - 66 - q[0] * Math.sin(a) - q[1] * Math.cos(a), h[2]], rotate: [0, 0, Math.sin(a / 2), Math.cos(a / 2)] };
};
const names = new Map(["Uno-R3-board", "Breadboard", ...parts.map((p) => p[0])].map((n) => [`shared-${n.toLowerCase()}`, n]));
writeFileSync(file, `${readFileSync(file, "utf8").trim().split("\n").map((l) => { const r = JSON.parse(l); if (r.kind === "instance") r.transform = at(names.get(r.cell)!); return JSON.stringify(r); }).join("\n")}\n`);
console.log(`${ID}: ${file}`);
s.close();
process.exit(0);
