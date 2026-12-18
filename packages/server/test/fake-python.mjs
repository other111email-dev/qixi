#!/usr/bin/env node
// Stand-in for "python whisper_worker.py" in tests (not speech recognition):
// says ready, then answers each request with the clip's size as text.
import { statSync } from "node:fs";
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
out({ ready: true, model: "fake" });
createInterface({ input: process.stdin }).on("line", (l) => {
  const r = JSON.parse(l);
  out({ id: r.id, text: `heard ${statSync(r.path).size} bytes${r.language ? ` in ${r.language}` : ""}`, language: r.language ?? "en", seconds: 0.01 });
});
