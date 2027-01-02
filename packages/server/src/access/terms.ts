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
import { escape, HEAD, NIGHT_CSS, NIGHT_HEAD, night, PAGE_CSS } from "./page.ts";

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
${words.parts.map((p) => `<section><h2>${escape(p.title)}</h2>${p.before ? `<p>${escape(p.before)}</p>` : ""}${p.list ? list(...p.list.map((x) => bold(x.text))) : ""}${p.text ? `<p>${bold(p.text)}</p>` : ""}${why(p.why)}</section>`).join("\n")}`;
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

/** Every part on a card of its own, over the night (Q0599). The whole page scrolls; nothing scrolls inside it. */
const AGREE_CSS = `${NIGHT_CSS}body{display:block;font-size:16px;padding-bottom:24vw}main{max-width:720px;margin:auto;padding:0;border:0;background:none}.hero{text-align:center;color:#fff;margin:24px 0;text-shadow:0 0 6px #120e30,0 0 14px #120e30,0 2px 2px #120e30}.hero h1{font-size:34px;line-height:1.2}.hero p{max-width:32em;margin:4px auto;color:#e5e0ff}section,.short{border:1px solid var(--border);border-radius:16px;padding:14px 18px;margin:0 0 12px;background:var(--card)}.short{background:var(--soft)}@supports (color:color-mix(in srgb,red,red)){section{background:color-mix(in srgb,var(--card) 94%,transparent)}.short{background:color-mix(in srgb,var(--soft) 94%,transparent)}}section h2{font-size:17px;margin:0 0 4px}.end{text-align:center}#agree{font-weight:600;padding:12px 28px;margin:8px 0}button.no{background:none;color:var(--accent)}:focus-visible{outline:3px solid var(--accent);outline-offset:2px}.error{color:#b3261e}@media (prefers-color-scheme:dark){.error{color:#ff8a80}}@media (max-width:560px){body{padding-bottom:92vw}}`;

/**
 * What somebody signed in gets, wherever they go, until they agreed to these rules (Q0590). At the address they asked for, so that loading it
 * again leads there. The server holds to it. Agreeing stands after the last rule, so whoever gets there came past all of them; nothing is locked until then.
 */
export function agreePage(o: { nonce: string; person: string; operator?: Operator | undefined; host?: string | undefined; /** They agreed to older ones. */ again?: boolean }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${NIGHT_HEAD}<title>${o.again ? "The rules" : "Welcome"} · Qixi</title><style nonce="${o.nonce}">${PAGE_CSS}${TEXT_CSS}${AGREE_CSS}</style></head><body>${night(o.nonce)}<main>
<header class="hero"><h1>${o.again ? "A few rules have changed" : "Welcome to Qixi"}</h1>
<p>${o.again ? `Welcome back, ${escape(o.person)}. Please have another look before you go on.` : `Good to have you here, ${escape(o.person)}. Before you start, here's what we ask of each other and what to know.`}</p></header>
${rules()}
<section class="end"><p id="why" class="error" role="alert" hidden></p>
<button type="button" id="agree">Agree and open Qixi</button><br><button type="button" class="no" id="out">Not now, sign me out</button>
<div class="muted">${runBy(o.operator, whereOf(o.host))}<p>What Qixi keeps, and who gets it: <a href="/privacy" target="_blank" rel="noopener">Privacy</a>. You can also <a href="${DELETE_ACCOUNT_PATH}">delete your account</a> without agreeing.</p></div></section>
<script nonce="${o.nonce}">"use strict";
const $ = (id) => document.getElementById(id);
let busy = false;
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
$("agree").onclick = () => go({ agree: ${RULES_VERSION} }, () => location.reload());
$("out").onclick = () => go({ signOut: true }, () => location.replace("/sign-in"));</script>
</main></body></html>`;
}
