#!/usr/bin/env node
// Stand-in for the Claude Code CLI in tests (not a model): `auth status` says signed in; `-p` with stream-json
// input answers with a fixed description of "the picture", and records the arguments it got next to itself.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const args = process.argv.slice(2);
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
if (args[0] === "auth") {
  out({ loggedIn: true });
  process.exit(0);
}
if (args[0] === "--version") {
  process.stdout.write("9.9.9 (fake)\n");
  process.exit(0);
}
if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify(args) + "\n");
const reply = (images) => {
  out({ type: "system", subtype: "init", session_id: "fake-session" });
  out({ type: "assistant", message: { content: [{ type: "text", text: images ? `A green circuit board; the label reads "MB-7"; ${images} picture(s) seen.` : "No picture." }] } });
  out({ type: "result", is_error: false, session_id: "fake-session" });
};
if (args.includes("stream-json") && args.includes("--input-format")) {
  createInterface({ input: process.stdin }).on("line", (l) => {
    const m = JSON.parse(l);
    reply(m.message.content.filter((b) => b.type === "image").length);
  });
} else reply(0);
