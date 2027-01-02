/**
 * /terms (Qixi Q0420, short since Q0590): what isn't allowed on a Qixi server, that it is used at one's own risk, and from what age; open to
 * anybody like /privacy. Whoever signs in agrees to it once before anything of Qixi opens (`agreePage`, Gate.mustAgree). No lawyer has read it.
 *
 * The words are in @qixi/words, which Setup shows a part of too. Who answers for a server is known only from its settings (`QIXI_OPERATOR`):
 * without them the page says so, and promises nothing in anybody's name.
 */
import { DELETE_ACCOUNT_PATH, RULES_VERSION, TERMS_PATH } from "@zhinu/core";
import words from "@qixi/words/rules.json" with { type: "json" };
import { type Operator, runByHtml } from "./operator.ts";
import { escape, HEAD, PAGE_CSS } from "./page.ts";

export { TERMS_PATH };
const CHANGED = "1 January 2027";

/** For both pages: a list, a reason to open, what it is in short. */
export const TEXT_CSS = `main{max-width:680px}h2{font-size:16px;margin:24px 0 4px}ul{margin:8px 0;padding-left:20px}li{margin:6px 0}details{margin:4px 0;color:var(--muted)}summary{cursor:pointer;padding:4px 0;width:fit-content}.short{border:1px solid var(--accent);border-radius:10px;padding:8px 12px}`;
export const list = (...items: string[]) => `<ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul>`;
export const inShort = (text: string) => `<p class="short"><b>In short:</b> ${escape(text)}</p>`;
/** Only a reason, never a rule: who doesn't open it has read all that counts. */
export const why = (text: string) => `<details><summary>Why?</summary><p>${escape(text)}</p></details>`;
const bold = (text: string) => escape(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

/** The rules themselves, the same on both pages. */
const rules = (once = "") => `${inShort(words.short)}${once}
${words.parts.map((p) => `<h2>${escape(p.title)}</h2>${p.list ? list(...p.list.map((x) => bold(x.text))) : ""}${p.text ? `<p>${bold(p.text)}</p>` : ""}${why(p.why)}`).join("\n")}`;
const runBy = (by: Operator | undefined, where: string) =>
  by ? `<p>For the Qixi server${where}. Run by ${runByHtml(by)}</p>`
    : `<p><b>Nobody has filled in who runs this Qixi${where}.</b> These are the rules Qixi comes with; whoever runs the server may have others. Ask whoever invited you.</p>
<p class="muted">For whoever runs it: QIXI_OPERATOR and QIXI_OPERATOR_CONTACT in the server's settings.</p>`;
const whereOf = (host: string | undefined) => (host ? ` at ${escape(host)}` : "");

export function termsPage(o: { nonce: string; operator?: Operator | undefined; host?: string | undefined }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${HEAD}<title>Rules · Qixi</title><style nonce="${o.nonce}">${PAGE_CSS}${TEXT_CSS}</style></head><body><main>
<h1>Rules</h1>
${runBy(o.operator, whereOf(o.host))}
${rules(`<p>${escape(words.once)}</p>`)}

<p class="muted">If what is asked of you changes, Qixi asks you again. Last changed on ${CHANGED}. <a href="/privacy">Privacy</a></p>
<p><a href="/">Back to Qixi</a></p>
</main></body></html>`;
}

const AGREE_CSS = `main{display:flex;flex-direction:column}h1,p{flex:none}#rules{height:min(52vh,30em);min-height:9em;overflow-y:auto;overscroll-behavior:contain;border:1px solid var(--border);border-radius:10px;padding:0 14px 8px;margin:8px 0;background:var(--bg)}#rules:focus-visible,button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid var(--accent);outline-offset:2px}.do{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:4px 0 8px}button[aria-disabled=true]{opacity:.6}button.no{background:none;color:var(--accent);border:1px solid var(--border)}.error{color:#b3261e}@media (prefers-color-scheme:dark){.error{color:#ff8a80}}`;

/**
 * What somebody signed in gets, wherever they go, until they agreed to these rules (Q0590). At the address they asked for, so that loading it
 * again leads there. The server holds to it; that somebody came to the end is only this page's to say.
 */
export function agreePage(o: { nonce: string; person: string; operator?: Operator | undefined; host?: string | undefined; /** They agreed to older ones. */ again?: boolean }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${HEAD}<title>The rules · Qixi</title><style nonce="${o.nonce}">${PAGE_CSS}${TEXT_CSS}${AGREE_CSS}</style></head><body><main>
<h1>${o.again ? "The rules have changed" : "First, the rules"}</h1>
<p>You're signed in as ${escape(o.person)}. Read these to the end, then agree. ${o.again ? "Qixi asks again because what is asked of you changed." : "Qixi asks once, and again only if what is asked of you changes."}</p>
<div id="rules" role="region" aria-label="The rules" tabindex="0">
${runBy(o.operator, whereOf(o.host))}
${rules()}
<p id="end">That is all.</p>
</div>
<p id="say" class="muted" role="status">Scroll to the end of the rules to agree.</p>
<p id="why" class="error" role="alert" hidden></p>
<div class="do"><button type="button" id="agree" aria-disabled="true" aria-describedby="say">Agree</button><button type="button" class="no" id="out">Sign out</button></div>
<p class="muted">What Qixi keeps, and who gets it: <a href="/privacy" target="_blank" rel="noopener">Privacy</a>. You don't have to agree to leave: <a href="${DELETE_ACCOUNT_PATH}">Delete your account</a>.</p>
<script nonce="${o.nonce}">"use strict";
const $ = (id) => document.getElementById(id), box = $("rules"), b = $("agree"), say = $("say");
let read = false, busy = false;
// At once when all of it fits. A few pixels less than the end count: browsers round when the page is enlarged.
const look = () => {
  if (read || !box.clientHeight || box.scrollTop + box.clientHeight < box.scrollHeight - 8) return;
  read = true;
  b.setAttribute("aria-disabled", "false");
  say.textContent = "You've reached the end of the rules. You can agree now.";
};
box.addEventListener("scroll", look, { passive: true });
new ResizeObserver(look).observe(box);
look();
box.focus({ preventScroll: true });
const post = async (body) => {
  const r = await fetch("${TERMS_PATH}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => ({}))).error || "That didn't work. Try again."), { said: true });
};
const go = async (body, then) => {
  if (busy) return;
  busy = true;
  $("why").hidden = true;
  try { await post(body); return then(); } catch (e) { $("why").textContent = e.said ? e.message : "Qixi didn't answer. Try again."; $("why").hidden = false; }
  busy = false;
};
b.onclick = () => {
  if (read) return go({ agree: ${RULES_VERSION} }, () => location.reload());
  say.textContent = "";
  setTimeout(() => { say.textContent = "Not yet: scroll to the end of the rules first."; }, 50); // the same words again would be said to nobody
  box.focus();
};
$("out").onclick = () => go({ signOut: true }, () => location.replace("/sign-in"));</script>
</main></body></html>`;
}
