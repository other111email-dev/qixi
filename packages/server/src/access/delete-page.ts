/**
 * `/delete-account` (Qixi Q0400): what deleting one's account takes away, what stays, and the place to do it. It opens without signing in,
 * since app stores link to it, and needs no page of a knowledge base: somebody may be in none, or theirs may not start.
 * What it says about what goes and stays is what the code does (apps/qixi/src/front/leaving.ts, leave-for-good.ts): change both.
 */
import { DELETE_ACCOUNT_PATH, LEAVE_DAYS, REPORT_LIMITS as MOST } from "@zhinu/core";
import { escape, HEAD, PAGE_CSS } from "./page.ts";

const MORE_CSS = `[hidden]{display:none!important}main{max-width:560px}h2{font-size:15px;margin:18px 0 4px}ul{margin:4px 0;padding-left:20px}li{margin:4px 0}button.no{background:none;color:var(--accent);border:1px solid var(--border)}.do{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.error{color:#b3261e}@media (prefers-color-scheme:dark){.error{color:#ff8a80}}summary{cursor:pointer;padding:8px 0}`;
const page = (nonce: string, title: string, body: string, js = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8">${HEAD}<title>${escape(title)}</title><style nonce="${nonce}">${PAGE_CSS}${MORE_CSS}</style></head><body><main>
<h1>${escape(title)}</h1>${body}${js ? `\n<script nonce="${nonce}">"use strict";\n${js}</script>` : ""}
</main></body></html>`;

/** Of what one said once, and of reports (Qixi Q0420; safety/store.ts and safety/reports.ts, `forget`). */
const SAID = `<li>What you said OK to, and whom you blocked. Of reports you sent: your name and what you wrote with them, and those about an answer in your own chat whole.</li>`;
const REPORTED = `<li>A message or person you reported, without your name. A report about you too: your name, the message and its files, as they were. Each is deleted ${MOST.doneDays} days after a server admin is done with it, and ${MOST.mostDays} days after it came at the latest.</li>
<li>That somebody blocked you, without your name: what you wrote in rooms stays folded for them.</li>`;

/** The two lists, for who does it and for who only reads. */
const WHAT = `<h2>What is deleted</h2><ul>
<li>You, on this Qixi's list of people: your name, your picture, the Google or GitHub accounts you linked, and every browser, program and computer that is signed in as you.</li>
<li>Your chats with AIs, with their pictures and videos, and the AI keys and settings you saved, in every knowledge base.</li>
${SAID}
<li>Your private knowledge base, and every other one that nobody else is left in, with all that is in them.</li>
<li>Knowledge bases that you deleted before, for the others who were in them too.</li>
</ul><h2>What stays</h2><ul>
<li>What you made or wrote in knowledge bases and rooms that others keep, with your name in their history. Take out what you don't want to leave there before you delete your account.</li>
${REPORTED}
<li>Copies in the server's backups, until those are thrown away. Of the ones Qixi makes every night, the newest 8 are kept. Those from before an update or a change of format, or asked for in Settings, stay until newer ones take their place. Those the server admin made in the terminal stay until they delete them.</li>
<li>When the server admin puts a backup back, what was there before is kept beside it on the server, until they delete it.</li>
<li>What is somewhere else: an AI key still works until you end it where you got it, and messages of a room that is linked with Discord stay there.</li>
<li>What your own browsers keep, such as the places of your windows or a message you didn't send. Delete this site's data in the browser to remove it.</li>
</ul>`;

/** `kind`: several knowledge bases on a server; one, where the admin does it; or nobody signs in. */
export function deleteAccountPage(o: { nonce: string; kind: "several" | "one" | "open"; host?: string; signedIn: boolean }): string {
  const title = "Delete your Qixi account", at = o.host ? ` at ${escape(o.host)}` : "";
  if (o.kind === "open") return page(o.nonce, title, `<p>Nobody signs in to this Qixi, so there is no account here to delete. All that it has is on the computer it runs on: the folder of the knowledge base, and Qixi's settings folder. Whoever uses that computer can delete them.</p><p><a href="/">Back to Qixi</a></p>`);
  if (o.kind === "one") return page(o.nonce, title, `<p>On this Qixi${at} the server admin deletes accounts. Ask them to remove you: in Settings, under Server.</p>
<h2>What is deleted</h2><ul><li>You, on the list of people, with the accounts you linked, everything that is signed in as you, and the AI keys you saved here.</li>${SAID}</ul>
<h2>What stays</h2><ul><li>What you made or wrote here, with your name in its history. Everybody here works in the same knowledge base.</li>${REPORTED}<li>Your chats with AIs. Nobody sees them in Qixi any more. Delete them yourself before that, in the chat's list, or ask the server admin to take the files away.</li><li>Copies in the server's backups, until those are thrown away.</li></ul><p><a href="/">Back to Qixi</a></p>`);
  const how = `<p>If you change your mind, you have ${LEAVE_DAYS} days: sign in again and press Keep my account. After that it is gone, and nobody can bring it back.</p>`;
  if (!o.signedIn) return page(o.nonce, title, `<p>On this Qixi${at} you delete your account yourself: sign in, look at what goes, and type your name.</p>${how}
<div class="do"><button type="button" id="in">Sign in to delete it</button></div>${WHAT}
<p class="muted">You can't sign in any more? Ask the server admin for a link, or to remove you.</p>`, `document.getElementById("in").onclick = () => location.assign("/sign-in?go=${encodeURIComponent(DELETE_ACCOUNT_PATH)}");`);
  return page(o.nonce, title, `<p id="who">On this Qixi${at}.</p>${how}
<div id="now" role="status"><p class="muted">Looking at what is yours…</p></div>
<form id="ask" hidden><label for="name" id="label"></label><input id="name" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"><p id="why" class="error" role="alert" hidden></p><div class="do"><button id="yes" disabled>Delete my account</button><button type="button" class="no" id="no">Don't delete it</button></div></form>
<div class="do" id="back"><button type="button" class="no" id="home">Back to Qixi</button></div>${WHAT}`, `const $ = (id) => document.getElementById(id), text = (tag, words) => Object.assign(document.createElement(tag), { textContent: words });
const post = async (body) => {
  const r = await fetch("/api/kbs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), a = await r.json();
  if (!r.ok) throw Object.assign(new Error(a.error || (a.signIn ? "You're signed out here. Load this page again" : "That didn't work. Try again")), { said: true });
  return a;
};
const why = (e) => { $("why").textContent = e.said ? e.message : "Qixi didn't answer. Try again."; $("why").hidden = false; };
$("home").onclick = $("no").onclick = () => location.assign("/");
let me = "", key = "";
const same = (a, b) => a.normalize("NFKC").trim().replace(/\\s+/g, " ").toLowerCase() === b.normalize("NFKC").trim().replace(/\\s+/g, " ").toLowerCase();
$("name").oninput = () => { $("yes").disabled = !same($("name").value, me); };
const list = (title, rows) => rows.length ? [text("h2", title), rows.reduce((ul, row) => (ul.append(text("li", row)), ul), document.createElement("ul"))] : [];
const kept = (k) => k.name + (k.global ? ": everybody's on this server" : !k.was ? "" : k.owner ? ": " + k.owner + " owns it then" : ": whoever of its people opens it first owns it then");
const look = async () => {
  const a = await post({ do: "leaves" }), l = a.leaves;
  me = a.person;
  $("who").textContent = "You're signed in as " + me + ".";
  $("now").replaceChildren(...(l.not ? [text("p", l.not + ".")] : []),
    ...list("These go for good, with all that is in them", l.goes.map((k) => k.name + (k.own ? ": only yours" : k.deleted ? (k.others ? ": you deleted it before. It goes for the others who were in it too" : ": you deleted it before") : ": nobody else is in it"))),
    ...list("These stay, for the others in them", l.stays.map(kept)),
    ...(l.stays.some((k) => k.was) ? [text("p", "To choose the next owner yourself, first go back to Qixi: Your account, Your knowledge bases, People.")] : []));
  key = l.key;
  $("label").textContent = "To delete your account, type your name: " + me;
  $("ask").hidden = !!l.not;
  $("back").hidden = !l.not;
};
$("ask").onsubmit = async (e) => {
  e.preventDefault();
  $("yes").disabled = true;
  $("why").hidden = true;
  try {
    await post({ do: "deleteAccount", name: $("name").value, sure: key });
    return location.replace("${DELETE_ACCOUNT_PATH}");
  } catch (e) { why(e); }
  await look().catch(why);
  $("yes").disabled = !same($("name").value, me);
};
look().catch((e) => { $("now").replaceChildren(text("p", e.said ? e.message : "Qixi didn't answer. Load this page again.")); });`);
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** All that somebody gets who asked for it, wherever they go. `not`: this browser can't take it back; `held`: they are the only server admin by now. */
export function leavingPage(o: { nonce: string; person: string; until: string; not?: string; held?: true }): string {
  const title = `Your account is deleted on ${day(o.until)}`;
  return page(o.nonce, title, `<p>${escape(o.person)}, nothing is gone yet. ${o.held ? "You are the only server admin who can sign in now, so your account stays until there is another one. " : ""}Until then you can keep your account, with all that is yours. You are signed out everywhere else, and you connect your programs and computers again yourself.</p>
${o.not ? `<p role="status">${escape(o.not)}.</p>` : `<p id="why" class="error" role="alert" hidden></p><div class="do"><button type="button" id="keep">Keep my account</button></div>`}
<p class="muted"><a href="/sign-in">Sign in as somebody else</a></p><details><summary>What goes and what stays</summary>${WHAT}</details>`, `document.title = document.querySelector("h1").textContent = "Your account is deleted on " + new Date(${JSON.stringify(o.until)}).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const b = document.getElementById("keep"), why = document.getElementById("why");
if (b) b.onclick = async () => {
  b.disabled = true;
  why.hidden = true;
  try {
    const r = await fetch("${DELETE_ACCOUNT_PATH}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keep: true }) });
    if (r.ok) return location.replace("/");
    why.textContent = (await r.json()).error || "That didn't work. Try again.";
  } catch { why.textContent = "Qixi didn't answer. Try again."; }
  why.hidden = false;
  b.disabled = false;
};`);
}
