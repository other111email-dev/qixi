/** A stand-in for the native engine in tests (batch 44 E): it says any protocol number, and exits on real work. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export function plantedWorker(dir: string, protocol: number, methods: string[] = ["info"]): string {
  const path = join(dir, `planted-worker-${protocol}`);
  writeFileSync(path, `#!${process.execPath}
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
send({ type: "ready", protocol: "qixi-worker/1", title: "planted", lines: [] });
require("node:readline").createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (m.type === "stop") process.exit(0);
  if (m.type !== "request") return;
  if (m.method !== "info") process.exit(3);
  send({ type: "result", id: m.id, result: { protocol: ${protocol}, engine: "occt-native", build: "planted", methods: ${JSON.stringify(methods)}, buildOps: [] } });
}).on("close", () => process.exit(0));
`, { mode: 0o755 });
  return path;
}
