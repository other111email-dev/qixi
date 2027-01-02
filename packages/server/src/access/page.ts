/**
 * The sign-in page (Q0058): the one thing someone who isn't signed in gets. Self-contained (no page bundle, no other
 * file), in both themes. The link's code is in the address after `#`, which a browser doesn't send: it isn't in a
 * proxy's log or a Referer, and a chat app that fetches the link for a preview can't use it up.
 */
import { APP_ID, APP_IPHONE, APP_IPHONE_FIRST, APP_SERVER, APP_SHELL, APP_WAYS, DELETE_ACCOUNT_PATH, SERVICE_NAME, SHARE_CACHE, SHARE_KEPT_MS, SHARE_PATH, SHARE_WORKER_PATH, type SignInService } from "@zhinu/core";

/**
 * What a phone needs to put Qixi on its home screen, answered before anybody signed in (Q0180): these files and no folder.
 * They are the same in every Qixi and say nothing of this one. The night behind the sign-in page (Q0599) is among them.
 */
export const INSTALL_FILES: ReadonlySet<string> = new Set(["/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png", "/icon-maskable.png", "/icon-apple.png", ...["sky.js", "night.png", "night-stars.png", "night-phone.png", "night-phone-stars.png", "characters.png"].map((f) => `/night/${f}`)]);

/** Every page here may be the first one in the installed app: no address bar, the camera's notch, the status bar in the page's colour. */
export const HEAD = `<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="referrer" content="no-referrer"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#f6f3fd"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#2a2054"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Qixi"><link rel="icon" type="image/svg+xml" href="/icon.svg"><link rel="apple-touch-icon" href="/icon-apple.png"><link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials">`;

export const PAGE_CSS = `:root{color-scheme:light dark;--bg:#f6f3fd;--fg:#262140;--muted:#5f597d;--card:#fff;--soft:#f1ecfc;--border:#e0d9f0;--accent:#6f42cf;--on:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#2a2054;--fg:#f0edff;--muted:#c3bce6;--card:#33276b;--soft:#45377f;--border:#54459a;--accent:#b39aff;--on:#1d1836}}
*{box-sizing:border-box}body{font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;min-height:100dvh;margin:0;padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));overscroll-behavior:none;touch-action:manipulation;color:var(--fg);background:var(--bg)}
main{width:100%;max-width:420px;padding:24px;border:1px solid var(--border);border-radius:12px;background:var(--card)}
h1{font-size:19px;margin:0 0 8px}p{margin:8px 0}.muted{color:var(--muted);font-size:13px}
a{color:var(--accent)}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}
input{width:100%;font:inherit;font-size:16px;padding:8px 10px;margin:8px 0;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--fg)}
button{font:inherit;padding:8px 16px;border:0;border-radius:999px;background:var(--accent);color:var(--on);cursor:pointer}button:disabled{opacity:.6}`;

/**
 * The night of qixi.app behind a whole page (Q0599), the same in light and dark: only the cards change. It stands still while the page scrolls over it.
 * Only for the eye, so a screen reader hears nothing of it. Its room at the end of a page is where the people and the bridge are.
 */
export const NIGHT_CSS = `body{background:#141036;overscroll-behavior:auto}#sky,#more{position:fixed;z-index:-1;left:0;width:100%;image-rendering:pixelated;filter:brightness(1.12)}#sky{bottom:0}#more{top:0}@media (forced-colors:active){#sky,#more{display:none}}`;
/** Signing in: one card, high enough on the page to leave the people in sight. */
const SIGN_IN_CSS = `${NIGHT_CSS}body{place-items:start center;padding-top:max(16px,9vh,env(safe-area-inset-top))}main{max-width:440px;border-radius:16px}`;
export const NIGHT_HEAD = HEAD.replace(/(<meta name="theme-color"[^>]*content=")[^"]+/g, "$1#141036");
export const night = (nonce: string) => `<canvas id="more" aria-hidden="true" hidden></canvas><canvas id="sky" aria-hidden="true"></canvas><script src="/night/sky.js" nonce="${nonce}" defer></script>`;

/**
 * The services' buttons (Q0106), only where there are some. Google's rules ask for its G in its own colours on white, these
 * words and colours, and a place no lower than another service's (https://developers.google.com/identity/branding-guidelines,
 * read 2026-12-26; the G is the one of its own button). GitHub's ask for no logo, so it has none.
 */
const WITH_CSS = `.with{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.with button{display:flex;align-items:center;gap:10px;padding:9px 12px;border:1px solid #747775;background:#fff;color:#1f1f1f;font-size:14px;font-weight:500;line-height:20px}.with svg{width:18px;height:18px}`;
const G = `<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;
const button = (s: SignInService) => `<button type="button" data-with="${s}">${s === "google" ? G : ""}Sign in with ${SERVICE_NAME[s]}</button>`;

/** To an address of this Qixi, whatever was asked for. */
const GO = `const leave = (to) => {
  // Read as the browser will: it drops tabs and line breaks, so "/<tab>/other.site" is another site's address, and "/.//other.site" becomes one.
  let u;
  try { u = new URL(to, location.origin); } catch { u = null; }
  location.replace(u && u.origin === location.origin && !u.pathname.startsWith("//") ? u.pathname + u.search + u.hash : "/");
};`;

const JS = `"use strict";
const $ = (id) => document.getElementById(id);
const post = async (body) => {
  const r = await fetch("/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
};
const say = (t) => { $("say").textContent = t; };
let code = "";
const NO = "This link doesn't work any more: each link works once, and only for a day. Ask the server admin for a new one.";
let open = "";
const wanted = () => new URLSearchParams(location.search).get("go") || (location.pathname === "/sign-in" ? "/" : location.pathname);
${GO}
const go = () => leave(wanted());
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
    open = code;
    say("This link signs this browser in as " + r.person + " (" + r.level + "). It stays signed in for up to " + r.days + " days, and is signed out when nobody uses it for " + r.idle + " days.");
    $("paste").hidden = true;
    $("in").hidden = false;
    $("in").textContent = "Sign in as " + r.person;
    $("in").focus();
  } catch { say("Qixi didn't answer. Reload to try again."); }
};
// A pasted link to one knowledge base also says where to go afterwards.
const take = (link) => {
  try {
    const u = new URL(link.trim());
    if (u.origin === location.origin && u.searchParams.get("go")) history.replaceState(null, "", "/sign-in" + u.search);
  } catch {}
};
$("in").onclick = use;
$("paste").onsubmit = (e) => { e.preventDefault(); take($("link").value); look($("link").value); };
addEventListener("hashchange", () => look(location.hash));
if (location.hash.length > 1) look(location.hash);`;

/** Where to go afterwards stays in this tab: nothing of it is sent anywhere. */
const BACK = "qixi-after-sign-in";
/** With an open link the account is linked for whom it is; without one it signs in whoever has it linked. */
const WITH_JS = `
let sent = false;
for (const b of document.querySelectorAll("[data-with]")) b.onclick = async () => {
  b.disabled = true;
  try {
    const r = await post({ service: b.dataset.with, ...(open ? { code: open } : {}) });
    if (r.ok) { sent = true; sessionStorage.setItem("${BACK}", wanted()); location.assign(r.to); return; }
    say(r.error || NO);
  } catch { say("Qixi didn't answer. Try again."); }
  b.disabled = false;
};
// Back from the service with the browser's own button: the page is as it was left.
addEventListener("pageshow", () => { for (const b of document.querySelectorAll("[data-with]")) b.disabled = false; });
// Google's page may lie over the installed app and end there (Q0180): seen again, the app asks whether it is signed in by now.
document.addEventListener("visibilitychange", async () => {
  if (!sent || document.hidden) return;
  for (const b of document.querySelectorAll("[data-with]")) b.disabled = false;
  // 403: still nobody. Signed in, a server with several knowledge bases answers 404 here, as the address names none.
  try { const r = await fetch("/api/whoami", { cache: "no-store" }); if (r.ok || r.status === 404) go(); } catch {}
});`;

/**
 * "Get the app" (Q0180), and what is different inside it. The app has no address bar and, on an iPhone, no sign-in of
 * Safari's: a link is pasted there.
 */
const APP_JS = `
const shell = new RegExp(${JSON.stringify(APP_SHELL)}).test(navigator.userAgent);
const inApp = shell || matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const browser = navigator.userAgent + (navigator.maxTouchPoints > 1 ? " touch" : "");
if (shell) $("server").hidden = false;
if (inApp) { if (!code) say($("say").dataset.app); }
else {
  const how = ${JSON.stringify(APP_WAYS)}.find(([p]) => new RegExp(p).test(browser))[1];
  $("app-how").textContent = how + (new RegExp(${JSON.stringify(APP_IPHONE)}).test(browser) ? " ${APP_IPHONE_FIRST}" : "");
  $("app").hidden = false;
}
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  $("app-how").textContent = "";
  $("app-get").hidden = false;
  $("app-get").onclick = async () => { $("app-get").disabled = true; await e.prompt(); $("app").hidden = true; };
});
addEventListener("appinstalled", () => { $("app").hidden = true; });`;

/** The installed app takes files from other apps before anybody signed in too (Q0260): they wait in this browser, for a while. */
const SHARED_JS = `
if ("serviceWorker" in navigator && window.caches) (async () => {
  await navigator.serviceWorker.register("${SHARE_WORKER_PATH}", { scope: "${SHARE_PATH}" });
  if (!(await caches.has("${SHARE_CACHE}"))) return;
  const c = await caches.open("${SHARE_CACHE}"), r = await c.match("${SHARE_PATH}kept"), k = r && (await r.json());
  if (!k) return;
  if (Date.now() - k.at < ${SHARE_KEPT_MS}) $("shared").hidden = false;
  else for (const x of await c.keys()) if (!x.url.endsWith("/who")) await c.delete(x);
})().catch(() => {});`;

export const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The one button of somebody whom nobody invited (Q0110): to ask, or to come in where anyone may. Who asks is in the sealed cookie, not here; the answer's words take the page's place. */
const press = (what: "ask" | "enter" | "add") => `const b = document.getElementById("on"), p = document.querySelector("p");
b.onclick = async () => {
  b.disabled = true;
  try {
    const a = await fetch("/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ${what}: true }) }), r = await a.json();
    if (r.in) return on();
    p.textContent = r.text || r.error || "That didn't work. Try again.";
    if (r.title) document.title = document.querySelector("h1").textContent = r.title;
    if (r.waits) return wait(r.waits);
    // Answered, or this page is of no use any more (too old, the server started again, turned off): the button leads back to signing in.
    if (r.title || a.status === 400 || a.status === 409) { b.textContent = "Back to Qixi"; b.onclick = on;${what === "add" ? ` document.querySelector("main > a").remove();` : ""} }
  } catch { p.textContent = "Qixi didn't answer. Try again."; }
  b.disabled = false;
};`;
/**
 * After asking (Q0110, point 12): the page looks now and then whether the owner answered. Only while it is in sight, so a
 * forgotten tab asks nothing, and it stops after an hour. A yes signs nobody in: the page begins the ordinary sign-in.
 */
const WAIT = `const NAMES = ${JSON.stringify(SERVICE_NAME)}, words = document.getElementById("next"), knob = document.getElementById("on");
const post = async (body) => (await fetch("/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
let service = "", waiting = false, since = 0, last = 0, timer = 0;
const button = (label, press) => { knob.textContent = label; knob.onclick = press; knob.disabled = false; };
const later = () => { clearTimeout(timer); timer = setTimeout(look, Date.now() - since < 300000 ? 15000 : 60000); };
const wait = (s) => {
  service = s; waiting = true; since = last = Date.now();
  words.textContent = "This page goes on by itself when you're let in. You can also close it and sign in with " + NAMES[s] + " later.";
  button("Back to Qixi", on);
  later();
};
const go = async () => {
  knob.disabled = true;
  try {
    const r = await post({ service });
    if (r.ok) return location.assign(r.to);
    words.textContent = r.error || "That didn't work. Try again.";
  } catch { words.textContent = "Qixi didn't answer. Try again."; }
  knob.disabled = false;
};
const look = async () => {
  clearTimeout(timer);
  if (!waiting || document.hidden) return;
  last = Date.now();
  let r = {};
  // No answer from Qixi, or too many looked: the next look.
  try { r = await post({ waiting: true }); } catch {}
  if (!waiting) return;
  if (r.title) {
    waiting = false;
    document.title = document.querySelector("h1").textContent = r.title;
    document.querySelector("p").textContent = r.text;
    words.textContent = "";
    if (r.at !== "yes") return button("Back to Qixi", on);
    button("Sign in with " + NAMES[service], go);
    return go();
  }
  if (Date.now() - since < 3600000) return later();
  words.textContent = "No answer yet, and this page has stopped looking. You can also close it and sign in with " + NAMES[service] + " later.";
  button("Check again", () => { wait(service); return look(); });
};
// Back in sight: at once, but not for every flick between windows. The service's page may have lain over this one (Q0180) and been closed.
document.addEventListener("visibilitychange", () => { if (!waiting && !document.hidden) knob.disabled = false; if (Date.now() - last >= 5000) look(); else if (waiting && !document.hidden) later(); });
// Back from the service with the browser's own button.
addEventListener("pageshow", () => { knob.disabled = false; });`;
/** Google's page may have opened outside the installed app, which then knows nothing of it: the ways that don't need it. */
const AFTER_IN_APP = `if (navigator.standalone === true) { const p = document.createElement("p"); p.className = "muted"; p.textContent = "If this keeps happening in the app: sign in to Qixi in Safari, then add it to the Home Screen again. Or go back and paste a link."; document.querySelector("main").append(p); }
`;
const PRESS = { ask: "Ask to join", enter: "Come in", add: "Add it" };

/**
 * What the browser gets when it comes back from a service. A page and no redirect: the sign-in cookie is SameSite=Strict, so
 * a browser sends it only with what a page of this Qixi asks for. `on`: it goes on by itself.
 * `press`: its button asks to join, lets them in, or adds the account to them, instead. `waits`: the account at this service waits for the owner;
 * the line under the text is right without a script too, which then says that the page goes on by itself.
 */
export function afterServicePage(o: { nonce: string; title: string; text: string; on: boolean; press?: "ask" | "enter" | "add"; waits?: SignInService }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${NIGHT_HEAD}<title>${escape(o.title)}</title><style nonce="${o.nonce}">${PAGE_CSS}${SIGN_IN_CSS}</style></head><body>${night(o.nonce)}<main>
<h1>${escape(o.title)}</h1><p role="status">${escape(o.text)}</p>${o.waits || o.press === "ask" ? `<p id="next" role="status">${o.waits ? `After their yes, sign in with ${SERVICE_NAME[o.waits]} here again and you are in, without a link.` : ""}</p>` : ""}<button id="on">${o.on ? "Go on" : o.press ? PRESS[o.press] : "Back to Qixi"}</button>${o.press === "add" ? ` <a href="/">Don't add it</a>` : ""}
<script nonce="${o.nonce}">"use strict";
${GO}
// What the service sent goes out of the address bar and the history.
history.replaceState(null, "", "/sign-in");
const on = () => {
  const to = sessionStorage.getItem("${BACK}") || "/";
  sessionStorage.removeItem("${BACK}");
  // This browser only stood in for the phone's app (Q0180).
  if (to === "app") location.assign(${toApp()}); else leave(to);
};
document.getElementById("on").onclick = on;
${o.waits || o.press === "ask" ? `${WAIT}\n` : ""}${o.on ? "on();" : o.press || o.waits ? "" : AFTER_IN_APP}${o.on ? "" : o.waits ? `wait("${o.waits}");` : o.press ? press(o.press) : ""}</script>
</main></body></html>`;
}

/**
 * To the phone's app and no other one, as the page's script writes it. Android gives an intent's address only to the app of
 * that name (Chrome's documentation, "Android Intents with Chrome"; Firefox has it too). Another app that also wants the
 * scheme never gets the code. Every browser gets it, Apple's too, where it leads nowhere: there is no iPhone app yet, and the plain
 * address would go to any app there that claims the scheme, except inside the sheet of the app itself (Apple,
 * ASWebAuthenticationSession), which a page can't tell from Safari. The iPhone app (Q0310) comes back by an https address of its own.
 * `of`: whose code it is, as the app gives it to no other server. Files of the app from before 2026-12-29 looked for `code` and gave it to any: they find none.
 */
const toApp = (back?: { of: string; pass: string }) => {
  const at = `://signed-in/${back ? `?of=${encodeURIComponent(back.of)}&pass=${back.pass}` : ""}`;
  return `"intent${at}#Intent;scheme=${APP_ID};package=${APP_ID};end"`;
};

/** The phone's browser, standing in for the app (Q0180): on its way to the service, or with `back` on the way back. */
export function appLeavesPage(nonce: string, back?: { of: string; pass: string }): string {
  const title = back ? "Back to the Qixi app" : "Sign in to the Qixi app";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${NIGHT_HEAD}<title>${title}</title><style nonce="${nonce}">${PAGE_CSS}${SIGN_IN_CSS}</style></head><body>${night(nonce)}<main>
<h1>${title}</h1><p id="say" role="status">${back ? "One more step: go back to the app, and it signs you in." : "One moment…"}</p><button id="on"${back ? "" : " hidden"}>Open the Qixi app</button>
<script nonce="${nonce}">"use strict";
const b = document.getElementById("on");
${back ? `history.replaceState(null, "", "/sign-in");
sessionStorage.removeItem("${BACK}");
b.onclick = () => location.assign(${toApp(back)});
b.click();` : `const ask = location.hash.slice(1);
history.replaceState(null, "", location.pathname);
sessionStorage.setItem("${BACK}", "app");
const say = (t) => { document.getElementById("say").textContent = t; b.hidden = false; };
b.onclick = () => location.assign(${toApp()});
(async () => {
  try {
    const r = await (await fetch("/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: ask }) })).json();
    if (r.ok) location.replace(r.to);
    else say(r.error || "That didn't work. Start again in the app.");
  } catch { say("Qixi didn't answer. Start again in the app."); }
})();`}</script>
</main></body></html>`;
}

/** `form`: whether a link could work here at all. `services`: what else people can sign in with; `asking`: also to ask to join; `anyone`: also to come in. */
export function signInPage(o: { nonce: string; form: boolean; services?: SignInService[]; asking?: boolean; anyone?: boolean; /** Whose account is being deleted, who is signed in here (Q0400). */ leaving?: string; /** Its links to /privacy and /terms stay away (server-mode.ts). */ rulesLater?: true }): string {
  const services = o.services ?? [], anyone = !!o.anyone && services.length > 0, asking = anyone || (!!o.asking && services.length > 0);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${NIGHT_HEAD}<title>Sign in to Qixi</title><style nonce="${o.nonce}">${PAGE_CSS}${SIGN_IN_CSS}${services.length ? WITH_CSS : ""}</style></head><body>${night(o.nonce)}<main>
<h1>${o.form ? "Sign in to Qixi" : "Qixi answers only its own computer"}</h1>
${o.leaving ? `<p>${escape(o.leaving)}'s account is being deleted, and they are signed in here. <a href="${DELETE_ACCOUNT_PATH}">Keep the account</a></p>
` : ""}${o.form
    ? `<p id="say" role="status" data-app="You need a link from the server admin: copy it and paste it here.${services.length ? " Or choose an account below." : ""}">You need a link from the server admin: open it in this browser, or paste it here.${anyone ? " Without one, choose an account below: for now anyone may come in." : asking ? " Without one, choose an account below: then you can ask to join." : ""}</p>
<p class="muted" id="shared" role="status" hidden>What you shared waits on this device for up to ${SHARE_KEPT_MS / 60_000} minutes. Once you're signed in, Qixi asks where to put it.</p>
<form id="paste"><input id="link" aria-label="Sign-in link" placeholder="https://…/sign-in#…" inputmode="url" autocapitalize="none" autocorrect="off" autocomplete="off" spellcheck="false"><button>Continue</button></form>
<button id="in" hidden>Sign in</button>
${services.length ? `<div class="with" role="group" aria-label="With an account">${services.map(button).join("")}</div>
<p class="muted">${asking ? "If you have a link, open it first and choose the account here, once. Afterwards" : "An account works for people who were invited: open your link first and choose the account here, once. Afterwards"} it signs you in on any device, without a link. The server admin sees which account it is.</p>
` : ""}<p class="muted">There are no passwords${services.length ? " here" : ""}. The server admin makes links in Settings, under Server.${o.rulesLater ? "" : ` <a href="/privacy">Privacy</a>: what Qixi keeps, and who gets it. <a href="/terms">Rules</a>.`}</p>
<p class="muted" id="app" hidden>Get the app: <span id="app-how"></span><button type="button" id="app-get" hidden>Install Qixi</button></p>
<p class="muted" id="server" hidden>Your Qixi is somewhere else? <a href="${APP_SERVER}">Change server</a></p>
<script nonce="${o.nonce}">${JS}${services.length ? WITH_JS : ""}${APP_JS}${SHARED_JS}</script>`
    : `<p>To use it from a phone or another computer, its owner starts it with ZHINU_LAN=1 (this Wi-Fi only) or with sign-in on, and makes a sign-in link in Settings, under People and devices.</p>`}
</main></body></html>`;
}

/** A few words instead of a page, for a person: in the installed app there is no address bar to leave them by. `more`: text that is meant for a program. */
export function wordsPage(o: { nonce: string; title: string; text: string; more?: string; back?: boolean }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${NIGHT_HEAD}<title>${escape(o.title)}</title><style nonce="${o.nonce}">${PAGE_CSS}${SIGN_IN_CSS}</style></head><body>${night(o.nonce)}<main>
<h1>${escape(o.title)}</h1><p>${escape(o.text)}</p>${o.back === false ? "" : '<p><a href="/">Back to Qixi</a></p>'}${o.more ? `<pre>${escape(o.more)}</pre>` : ""}
</main></body></html>`;
}

/** For somebody signed in who is in no knowledge base (Q0117): the one thing they can do is make their own. */
export function nowherePage(o: { nonce: string; person: string; ask: string }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${NIGHT_HEAD}<title>Qixi</title><style nonce="${o.nonce}">${PAGE_CSS}${SIGN_IN_CSS}</style></head><body>${night(o.nonce)}<main>
<h1>You aren't in a knowledge base here yet</h1><p role="status">You're signed in as ${escape(o.person)}. Make one of your own, or ask whoever invited you to let you into theirs.</p>
<p class="muted">In Qixi only you see what is in your own. The server admin sees that you have one, its size and when it was last used, and may pause it. Whoever runs this server can get at everything on it, yours too: they can read its files, or sign in as you.</p><button id="own">Make my own</button>
<script nonce="${o.nonce}">"use strict";
const b = document.getElementById("own"), p = document.querySelector("p");
b.onclick = async () => {
  b.disabled = true;
  try {
    const r = await (await fetch("${o.ask}", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: "own" }) })).json();
    if (r.made) return location.replace("/k/" + r.made + "/");
    p.textContent = r.error || "That didn't work. Try again.";
  } catch { p.textContent = "Qixi didn't answer. Try again."; }
  b.disabled = false;
};</script>
</main></body></html>`;
}

/** Nothing but this page's own style and script runs or loads, and no other site may frame it. */
/**
 * Pictures on the apps' pages come from this server or are made in the page, so an address that reaches a page (an AI's
 * answer, somebody's note) is never fetched as one. The browser tile's web pages are pages of their own: not held to it.
 * And no other site shows Qixi inside a page of its own, where a click could be led astray. Nothing of ours does: the
 * desktop app and its browser tile open whole pages, and Niulang is a part of the same page.
 */
export const APP_POLICY = "img-src 'self' data: blob:; frame-ancestors 'self'";
/**
 * For a page asked for by a browser or the phone app: it shows no page inside itself either (Qixi's pages have none), so no other
 * site is there when the Android app gives a shared file to whichever frame of the window asks for one (Q0260). The desktop
 * app's browser tile is an Electron <webview>, so its window goes without.
 */
export const pagesPolicy = (agent: string | undefined): string => (/ Electron\//.test(agent ?? "") ? APP_POLICY : `${APP_POLICY}; frame-src 'self'`);
export const pagePolicy = (nonce: string) => `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src 'self'; manifest-src 'self'; worker-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`;
