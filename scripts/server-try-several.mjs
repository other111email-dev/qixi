#!/usr/bin/env node
/**
 * server-try-several.mjs: a private knowledge base on a Qixi server with several (Q0112, Q0119), for the throwaway machines of
 * .github/workflows/public-server.yml: somebody makes one and works in it, and it is looked at again after a backup, a restore, an
 * update. It writes into the server: never point it at one in use.
 *
 *   node scripts/server-try-several.mjs <port, or https://<name>> <state file> make <an owner's link> <an editor's link>    prints its address
 *   node scripts/server-try-several.mjs <port, or https://<name>> <state file> add <cell>
 *   node scripts/server-try-several.mjs <port, or https://<name>> <state file> look [--has a,b] [--not c]
 *   node scripts/server-try-several.mjs <port, or https://<name>> <state file> copy <cell>    its project, to the shared one (last: it stays there)
 *   node scripts/server-try-several.mjs <port, or https://<name>> <state file> second         another one, by the owner; prints its address
 *
 *   node scripts/server-try-several.mjs <port, or https://<name>> <state file> lied           its process lies (server-try-walls.sh lie): the front goes on
 *   node scripts/server-try-several.mjs <port, or https://<name>> <state file> model <knowledge base> <file>    a simulation reads that model file
 *   node scripts/server-try-several.mjs <port, or https://<name>> <state file> enter <an owner's link> <an editor's link>  signs both in, no more
 *   node scripts/server-try-several.mjs <port, or https://<name>> <state file> still          both are still signed in; also on a server with one
 *
 * The state file keeps the two cookies between calls. A port: this machine's own, with what a proxy adds made up.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { request as secure } from "node:https";
import { createRequire } from "node:module";
import { join } from "node:path";
import { connectSession } from "../packages/core/src/index.ts";

const [where, state, what, ...rest] = process.argv.slice(2), outside = where?.startsWith("https://");
if (!where || !state || !["make", "add", "look", "copy", "second", "lied", "model", "enter", "still"].includes(what)) throw new Error("server-try-several.mjs <port, or https://<name>> <state file> make <owner's link> <editor's link> | add <cell> | look [--has a,b] [--not c]");
const kept = what === "make" || what === "enter" ? { origin: new URL(rest[0]).origin } : JSON.parse(readFileSync(state, "utf8")), host = new URL(kept.origin).host;
const to = outside ? new URL(where) : undefined, proxy = outside ? {} : { host, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "x-forwarded-host": host };
const ask = (path, headers, body) => new Promise((ok, no) => {
  const r = (outside ? secure : request)({ host: to?.hostname ?? "127.0.0.1", port: outside ? to.port || 443 : where, path, method: body ? "POST" : "GET", headers: { ...proxy, ...headers, ...(body ? { origin: kept.origin, "content-type": "application/json" } : {}) } }, (res) => {
    let text = "";
    res.on("data", (d) => (text += d));
    res.on("error", no).on("close", () => no(new Error("cut off")));
    res.on("end", () => ok({ status: res.statusCode, text, location: String(res.headers.location ?? ""), cookie: String(res.headers["set-cookie"] ?? "").split(";")[0] }));
  });
  r.on("error", no).setTimeout(60_000, () => r.destroy(new Error("no answer in a minute")));
  r.end(body && JSON.stringify(body));
});
const failed = [];
const check = (name, good, seen) => {
  console.error(`${good ? "ok    " : "FAILED"} ${name}: ${typeof seen === "string" ? seen : JSON.stringify(seen)}`);
  if (!good) failed.push(name);
};
const WS = createRequire(join(import.meta.dirname, "../packages/server/package.json"))("ws");
const open = (kb, cookie) => connectSession(`${outside ? `wss://${to.host}` : `ws://127.0.0.1:${where}`}/k/${kb}/rpc`, { kind: "human", id: "x" }, class extends WS {
  constructor(at) {
    super(at, { headers: { ...proxy, origin: kept.origin, cookie } });
  }
}, 60_000);

if (what === "still") {
  // With several, the page's old address leads to one of theirs, and this question is asked in the shared one.
  const who = async (cookie) => {
    const r = await ask("/", { accept: "text/html", ...(cookie ? { cookie } : {}) }), at = /^\/k\/[^/]+\//.test(r.location) ? "/k/shared" : "";
    if (cookie && r.status !== 200 && !at) return `HTTP ${r.status} at /`;
    return `HTTP ${(await ask(`${at}/api/whoami`, cookie ? { cookie } : {})).status}`;
  };
  check("nobody gets in without a sign-in", (await who()) !== "HTTP 200", await who());
  for (const w of ["owner", "editor"]) check(`the ${w} is still signed in`, (await who(kept[w])) === "HTTP 200", await who(kept[w]));
  process.exit(failed.length ? 1 : 0);
}
if (what === "make" || what === "enter") {
  for (const [who, link] of [["owner", rest[0]], ["editor", rest[1]]]) {
    const r = await ask("/sign-in", {}, { code: new URL(link).hash.slice(1) });
    check(`the ${who}'s link signs in`, r.status === 200 && r.cookie.startsWith("__Host-"), `HTTP ${r.status}`);
    kept[who] = r.cookie;
  }
  if (what === "enter") {
    writeFileSync(state, JSON.stringify(kept), { mode: 0o600 });
    process.exit(failed.length ? 1 : 0);
  }
  const made = JSON.parse((await ask("/api/kbs", { cookie: kept.editor }, { do: "own" })).text);
  check("an editor makes one of their own", /^[a-z0-9]{10}$/.test(made.made ?? ""), made.error ?? made.made);
  kept.id = made.made;
  writeFileSync(state, JSON.stringify(kept), { mode: 0o600 });
}
if (what === "copy") {
  const s = await open(kept.id, kept.editor), cell = (await s.call("kb.cells", {})).cells.find((c) => JSON.stringify(c).includes(rest[0])), project = /projects\/([^/"]+)/.exec(JSON.stringify(cell ?? {}))?.[1];
  s.close();
  const r = JSON.parse((await ask("/api/kbs", { cookie: kept.editor }, { do: "carry", id: kept.id, project, to: "shared", move: false })).text), b = await open("shared", kept.editor);
  check(`${rest[0]}'s project (${project}) goes to the shared one`, !r.error && JSON.stringify((await b.call("kb.cells", {})).cells).includes(rest[0]), r.error ?? "copied");
  b.close();
  process.exit(failed.length ? 1 : 0);
}
if (what === "lied") {
  const said = [];
  for (let i = 0; i < 24; i++) said.push(await ask(`/k/${kept.id}/api/whoami`, { cookie: kept.editor }).then((r) => r.status, (e) => e.code ?? e.message));
  check("each is answered or cut off", !said.includes("no answer in a minute"), said.length);
  check("an answer that is none is refused", said.includes(502), said);
  const shared = await ask("/k/shared/api/whoami", { cookie: kept.owner });
  check("the shared one answers all the while", shared.status === 200, `HTTP ${shared.status}`);
  process.exit(failed.length ? 1 : 0);
}
if (what === "model") {
  // In their own an editor's, beside the cell that `add uses-a-model` made (the same text opens it); in the shared one the server admin's, who may name any there.
  const [kb, file] = rest, s = await open(kb, kb === "shared" ? kept.owner : kept.editor);
  await s.call("cell.importNetlist", { name: "uses-a-model", text: "* uses-a-model\nV1 in 0 DC 10\nR1 in out 1k\nR2 out 0 1k\n.end\n" }).then((r) => s.call("cell.open", { id: r.designId }));
  // Names of its own: Qixi puts the cell's circuit beside it.
  const r = await s.call("sim.run", { text: `* a model\n.include ${file}\nV9 x9 0 DC 10\nX9 x9 y9 half\nR9 y9 0 1k\n.control\nop\nprint v(y9)\nwrite out.raw\n.endc\n.end\n`, record: false }).catch((e) => ({ run: { error: e.message }, log: "" }));
  check(`a simulation reads ${file}`, /v\(y9\) = 5\.0/.test(r.log), r.run.error ?? r.log.slice(-300));
  s.close();
  process.exit(failed.length ? 1 : 0);
}
if (what === "second") {
  const made = JSON.parse((await ask("/api/kbs", { cookie: kept.owner }, { do: "own" })).text), s = await open(made.made, kept.owner);
  check("the server's owner makes one of their own", Array.isArray((await s.call("kb.cells", {})).cells), made.made);
  console.log(made.made);
  s.close();
  process.exit(failed.length ? 1 : 0);
}
if (what === "add") {
  const s = await open(kept.id, kept.editor);
  // A text of its own each time: the very same one opens the cell made of it before, under the name it has.
  const r = await s.call("cell.importNetlist", { name: rest[0], text: `* ${rest[0]}\nV1 in 0 DC 10\nR1 in out 1k\nR2 out 0 1k\n.end\n` });
  check(`${rest[0]} is made, not found`, !r.there, r.there ?? "new");
  s.close();
} else {
  // Whoever looks after the server gets the same answer as for one that isn't there.
  const [theirs, none] = await Promise.all([kept.id, "nothere123"].map((id) => ask(`/k/${id}/api/whoami`, { cookie: kept.owner })));
  check("it isn't there for the server's owner", theirs.status === 404 && theirs.text === none.text, `HTTP ${theirs.status}`);
  check("nor in what they are told", !(await ask("/api/kbs", { cookie: kept.owner })).text.includes(kept.id), "not named");
}
const list = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1].split(",") : []);
const s = await open(kept.id, kept.editor), cells = JSON.stringify((await s.call("kb.cells", {})).cells), shared = await open("shared", kept.owner);
for (const c of what === "add" ? [rest[0]] : list("--has")) check(`${c} is in it`, cells.includes(c), c);
for (const c of list("--not")) check(`${c} isn't`, !cells.includes(c), c);
check("the shared one opens too, with nothing of it", ((x) => Array.isArray(x) && ![...list("--has"), ...list("--not")].some((c) => JSON.stringify(x).includes(c)))((await shared.call("kb.cells", {})).cells), "its own cells");
s.close();
shared.close();
if (what === "make") console.log(kept.id);
if (failed.length) console.error(`Failed: ${failed.join("; ")}\nThe cells it lists: ${cells}`);
process.exit(failed.length ? 1 : 0);
