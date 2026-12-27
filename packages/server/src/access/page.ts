/**
 * The sign-in page (Q0058): the one thing someone who isn't signed in gets. Self-contained (no page bundle, no other
 * file), in both themes. The link's code is in the address after `#`, which a browser doesn't send: it isn't in a
 * proxy's log or a Referer, and a chat app that fetches the link for a preview can't use it up.
 */
const CSS = `:root{color-scheme:light dark;--bg:#fafafa;--fg:#333;--muted:#6b6b6b;--card:#fff;--border:#ddd;--accent:#3a6ea5}
@media (prefers-color-scheme:dark){:root{--bg:#1e1e1e;--fg:#ddd;--muted:#a0a0a0;--card:#262626;--border:#444;--accent:#5b93cf}}
*{box-sizing:border-box}body{font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;color:var(--fg);background:var(--bg)}
main{width:100%;max-width:420px;padding:24px;border:1px solid var(--border);border-radius:12px;background:var(--card)}
h1{font-size:19px;margin:0 0 8px}p{margin:8px 0}.muted{color:var(--muted);font-size:13px}
input{width:100%;font:inherit;padding:8px 10px;margin:8px 0;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--fg)}
button{font:inherit;padding:8px 16px;border:0;border-radius:999px;background:var(--accent);color:#fff;cursor:pointer}button:disabled{opacity:.6}`;

const JS = `"use strict";
const $ = (id) => document.getElementById(id);
const post = async (body) => {
  const r = await fetch("/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
};
const say = (t) => { $("say").textContent = t; };
let code = "";
const NO = "This link doesn't work any more: each link works once, and only for a day. Ask the owner of this Qixi for a new one.";
const go = () => {
  const to = new URLSearchParams(location.search).get("go") || (location.pathname === "/sign-in" ? "/" : location.pathname);
  // Read as the browser will: it drops tabs and line breaks, so "/<tab>/other.site" is another site's address, and "/.//other.site" becomes one.
  let u;
  try { u = new URL(to, location.origin); } catch { u = null; }
  location.replace(u && u.origin === location.origin && !u.pathname.startsWith("//") ? u.pathname + u.search + u.hash : "/");
};
const use = async () => {
  $("in").disabled = true;
  try {
    const r = await post({ code });
    if (r.ok) return go();
    say(r.error || NO);
    if (r.again) { $("in").disabled = false; return; }
  } catch { say("Qixi didn't answer. Try again."); $("in").disabled = false; return; }
  $("in").hidden = true;
  $("paste").hidden = false;
};
const look = async (text) => {
  code = (text.split("#").pop() || "").trim();
  if (!code) return;
  // Out of the address bar and the history, before anything else.
  history.replaceState(null, "", location.pathname + location.search);
  try {
    const r = await post({ code, look: true });
    if (r.again) {
      // The link still works: a button to try it again, as it is no longer in the address bar.
      say(r.error);
      $("paste").hidden = true; $("in").hidden = false; $("in").textContent = "Try again";
      $("in").onclick = () => { $("in").onclick = use; $("in").hidden = true; $("paste").hidden = false; look(text); };
      return;
    }
    if (!r.ok) { say(r.error || NO); return; }
    if (r.app) return use();
    say("This link signs this browser in as " + r.person + " (" + r.level + "). It stays signed in until it is removed or " + r.days + " days have passed.");
    $("paste").hidden = true;
    $("in").hidden = false;
    $("in").textContent = "Sign in as " + r.person;
    $("in").focus();
  } catch { say("Qixi didn't answer. Reload to try again."); }
};
$("in").onclick = use;
$("paste").onsubmit = (e) => { e.preventDefault(); look($("link").value); };
addEventListener("hashchange", () => look(location.hash));
if (location.hash.length > 1) look(location.hash);`;

/** `why`: what the page says first. `form`: whether a link could work here at all. */
export function signInPage(o: { nonce: string; form: boolean }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Sign in to Qixi</title><style nonce="${o.nonce}">${CSS}</style></head><body><main>
<h1>${o.form ? "Sign in to Qixi" : "Qixi answers only its own computer"}</h1>
${o.form
    ? `<p id="say" role="status">You need a link from the owner of this Qixi: open it in this browser, or paste it here.</p>
<form id="paste"><input id="link" aria-label="Sign-in link" placeholder="https://…/sign-in#…" autocomplete="off" spellcheck="false"><button>Continue</button></form>
<button id="in" hidden>Sign in</button>
<p class="muted">There are no passwords. The owner makes links in Settings, under Server.</p>
<script nonce="${o.nonce}">${JS}</script>`
    : `<p>To use it from a phone or another computer, its owner starts it with ZHINU_LAN=1 (this Wi-Fi only) or with sign-in on, and makes a sign-in link in Settings, under People and devices.</p>`}
</main></body></html>`;
}

/** Nothing but this page's own style and script runs or loads, and no other site may frame it. */
/**
 * Pictures on the apps' pages come from this server or are made in the page, so an address that reaches a page (an AI's
 * answer, somebody's note) is never fetched as one. The browser tile's web pages are pages of their own: not held to it.
 */
export const APP_POLICY = "img-src 'self' data: blob:";
export const pagePolicy = (nonce: string) => `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`;
