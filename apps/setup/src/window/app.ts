/**
 * Qixi Setup's page (Qixi Q0049). Plain DOM, words not icons, Qixi's shared look (`.chip`, `.mini`, `button.primary`,
 * the theme variables). Served by main.ts with its types stripped, so only erasable TypeScript here.
 * Text from files and from the AI's suggestion is only ever set as text, never as HTML.
 */
type Api = {
  call(method: string, args?: Record<string, unknown>): Promise<any>;
  onOutput(cb: (chunk: string) => void): void;
  onRecommend(cb: (r: any) => void): void;
};
const api = (window as unknown as { qixiSetup: Api }).qixiSetup;

const $ = (id: string) => document.getElementById(id)!;

function h(tag: string, attrs: Record<string, string | boolean | ((e: Event) => void)> = {}, ...kids: (Node | string | undefined | false)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "function") el.addEventListener(k, v);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false) el.setAttribute(k, v);
  }
  for (const k of kids) if (k !== undefined && k !== false) el.append(k);
  return el;
}
const json = (v: unknown) => JSON.stringify(v, null, 2);
/** Append the children that are there (skips undefined / false, like h()). */
const put = (el: HTMLElement, ...kids: (Node | string | undefined | false)[]) => {
  for (const k of kids) if (k !== undefined && k !== false) el.append(k);
};

// ── Theme: light, dark or the system's (remembered here, like the Qixi apps' useTheme) ─────────────────────────────
const THEME_KEY = "qixi-setup.theme";
async function setTheme(choice: string) {
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    /* kept for this visit only */
  }
  const r = await api.call("theme", { theme: choice });
  document.documentElement.dataset.theme = r.dark ? "dark" : "light";
  for (const b of document.querySelectorAll<HTMLElement>("[data-theme-choice]")) b.classList.toggle("on", b.dataset.themeChoice === choice);
}

// ── Pages ────────────────────────────────────────────────────────────────────────────────────────────────────────
const loaders: Record<string, () => Promise<void>> = { connect: loadConnect, install: loadInstall, extras: loadExtras, uninstall: loadUninstall };
let page = "connect";
async function show(p: string) {
  page = p;
  for (const s of document.querySelectorAll<HTMLElement>(".setup-page")) s.hidden = s.dataset.page !== p;
  for (const b of document.querySelectorAll<HTMLElement>("[data-go]")) b.classList.toggle("on", b.dataset.go === p);
  await loadStatus();
  await loaders[p]?.();
  renderSuggestion();
}

async function loadStatus() {
  const s = await api.call("status");
  const inst = s.installed ? `Qixi ${s.installed.version} is installed` : "Qixi isn't installed yet";
  const car = s.carried ? `this Setup carries Qixi ${s.carried.version}` : "this Setup carries no Qixi";
  $("status").textContent = `${inst}; ${car}. ${s.system}, Setup ${s.setup.version}.`;
}

// ── The AI's suggestion (recommend), marked as such ───────────────────────────────────────────────────────────────
let suggestion: any = null;
const APP_NAMES: Record<string, string> = {};
const EXTRA_NAMES: Record<string, string> = { python: "Python 3", "numpy-scipy": "numpy and scipy" };
function suggested(kind: "connect" | "extras", id: string) {
  return !!suggestion?.[kind]?.includes(id);
}
function renderSuggestion() {
  const box = $("suggestion");
  box.replaceChildren();
  box.hidden = !suggestion;
  if (!suggestion) return;
  const parts: string[] = [];
  if (suggestion.install) parts.push("install the Qixi this Setup carries");
  if (suggestion.connect?.length) parts.push(`connect ${suggestion.connect.map((a: string) => APP_NAMES[a] ?? a).join(", ")}`);
  if (suggestion.extras?.length) parts.push(`add ${suggestion.extras.map((x: string) => EXTRA_NAMES[x] ?? x).join(", ")}`);
  put(box,
    h("strong", {}, "Suggested by your AI"),
    h("span", { class: "muted" }, ` (${suggestion.by ?? "an AI app"}, ${new Date(suggestion.at).toLocaleString()}): `),
    parts.join("; ") || "no choices",
    suggestion.note ? h("div", { class: "setup-note" }, suggestion.note) : undefined,
    h("div", { class: "muted" }, "Nothing happens until you click. "),
    h("button", { class: "mini", click: async () => { await api.call("dismissRecommend"); suggestion = null; await show(page); } }, "Dismiss"),
  );
}

// ── Connect your AI ──────────────────────────────────────────────────────────────────────────────────────────────
const STATE_WORDS: Record<string, string> = {
  "not-found": "Not found on this computer",
  "not-connected": "Not connected",
  "connected-setup": "Connected to Qixi Setup",
  "connected-qixi": "Connected to Qixi",
  "connected-other": "Has a different Qixi entry",
  unreadable: "Its settings file isn't plain JSON: paste the lines yourself",
};

async function loadConnect() {
  const [apps, bridge, lines] = await Promise.all([api.call("apps"), api.call("qixiBridge"), api.call("otherLines", { which: "setup" })]);
  const list = $("apps");
  list.replaceChildren();
  for (const a of apps) {
    APP_NAMES[a.id] = a.name;
    const detail = h("div");
    const card = h("div", { class: `setup-card${suggested("connect", a.id) ? " setup-suggested" : ""}`, "data-app": a.id },
      h("div", { class: "setup-card-head" }, h("h3", {}, a.name), suggested("connect", a.id) && h("span", { class: "role-badge" }, "suggested by your AI")),
      h("div", { class: "muted" }, `${STATE_WORDS[a.state] ?? a.state} · ${a.file}`),
      h("div", { class: "setup-actions" },
        h("button", { class: "mini", click: () => planFor(a, "setup", "add", detail) }, a.state === "connected-setup" ? "Show the entry" : "Connect"),
        bridge.available && h("button", { class: "mini", click: () => planFor(a, "qixi", "add", detail) }, "Switch to Qixi's own bridge"),
        a.state.startsWith("connected") && h("button", { class: "mini", click: () => planFor(a, "setup", "remove", detail) }, "Remove"),
      ),
      detail,
    );
    list.append(card);
  }
  $("other-lines").textContent = lines.json ?? lines.error ?? "";
}

async function planFor(a: any, which: string, mode: string, into: HTMLElement) {
  const r = await api.call("planConnect", { app: a.id, which, mode });
  into.replaceChildren();
  if (r.error) return void into.append(h("p", { class: "setup-warn" }, r.error));
  const p = r.plan;
  if (p.action === "none") return void into.append(h("p", { class: "muted" }, p.reason));
  if (p.action === "manual") {
    into.append(h("p", { class: "setup-warn" }, p.reason), h("pre", { class: "setup-code" }, p.snippet), h("div", { class: "setup-actions" }, h("button", { class: "mini", click: () => api.call("copy", { text: p.snippet }) }, "Copy")));
    if (p.command) into.append(h("p", { class: "muted" }, "Or run:"), h("pre", { class: "setup-code" }, p.command));
    return;
  }
  put(into,
    h("p", {}, mode === "remove" ? `Remove the "qixi" entry from ${p.file}:` : `In ${p.file}, ${p.before ? "replace" : "add"} the "qixi" entry:`),
    p.before !== undefined && h("div", {}, h("div", { class: "muted" }, "Now"), h("pre", { class: "setup-code setup-before" }, json(p.before))),
    p.after !== undefined && h("div", {}, h("div", { class: "muted" }, "After"), h("pre", { class: "setup-code setup-after" }, json(p.after))),
    p.sharedWith?.length && h("p", { class: "setup-warn" }, `${p.sharedWith.join(" and ")} ${p.sharedWith.length === 1 ? "reads" : "read"} this same file and entry, so this changes Qixi there too.`),
    h("p", { class: "muted" }, `Nothing else in the file changes. A copy of the file as it is now goes to ${p.backupDir}.`),
    p.command && h("p", { class: "muted" }, `Or run it yourself: ${p.command}`),
    h("div", { class: "setup-actions" },
      h("button", { class: "primary", click: async () => {
        const res = await api.call("applyConnect", { id: r.id });
        into.replaceChildren(h("p", { class: res.ok ? "setup-good" : "setup-warn" }, res.message));
        await loadConnect();
      } }, mode === "remove" ? "Remove it" : "Make this change"),
      h("button", { class: "mini", click: () => into.replaceChildren() }, "Cancel"),
    ),
  );
}

// ── Install ──────────────────────────────────────────────────────────────────────────────────────────────────────
let desktopShortcut = true;
/** The designs folder chosen on this page (one of those offered, or the one picked); undefined: the suggestion. */
let designsDir: string | undefined;
/** "Use at your own risk", before the plan: once, and again only when its words change (Q0590). */
let noticeDone = false;
const bold = (t: string) => t.split(/\*\*(.+?)\*\*/).map((x, i) => (i % 2 ? h("strong", {}, x) : x));
function noticeStep(box: HTMLElement, n: any) {
  const go = h("button", { class: "primary", id: "notice-go", click: async () => {
    noticeDone = true;
    await api.call("noticeSeen");
    await loadInstall();
    $("install-go")?.focus();
  } }, "Continue");
  box.replaceChildren(h("div", { id: "notice" },
    h("h3", {}, n.title),
    h("ul", {}, ...n.list.map((l: string) => h("li", {}, ...bold(l)))),
    h("details", {}, h("summary", {}, "Why?"), h("p", { class: "muted" }, n.why)),
    h("p", { class: "muted" }, n.licence),
    h("div", { class: "setup-actions" }, go, h("button", { class: "mini", click: () => api.call("openLink", { url: n.link }) }, "Read the licence")),
  ));
}

async function loadInstall() {
  const box = $("install-plan");
  box.replaceChildren();
  $("install-result").replaceChildren();
  const payload = await api.call("payload");
  $("use-carried").classList.toggle("on", payload.from === "carried");
  $("pick-payload").classList.toggle("on", payload.from === "picked");
  if (payload.error) return void box.append(h("p", { class: "muted" }, payload.error));
  if (!noticeDone) {
    const n = await api.call("notice");
    if (n) return noticeStep(box, n);
    noticeDone = true;
  }
  const status = await api.call("status");
  const r = await api.call("planInstall", { desktopShortcut, designsDir });
  if (r.error) return void box.append(h("p", { class: "setup-warn" }, r.error));
  const p = r.plan;
  const verb = p.kind === "install" ? `Install Qixi ${p.to}` : p.kind === "upgrade" ? `Upgrade to Qixi ${p.to}` : p.kind === "downgrade" ? `Go back to Qixi ${p.to}` : `Reinstall Qixi ${p.to}`;
  const ack = h("input", { type: "checkbox", id: "ack" }) as HTMLInputElement;
  const go = h("button", { class: "primary", id: "install-go" }, verb) as HTMLButtonElement;
  go.disabled = !!p.blocked || p.needsAcknowledge;
  ack.addEventListener("change", () => (go.disabled = !!p.blocked || (p.needsAcknowledge && !ack.checked)));
  go.addEventListener("click", async () => {
    go.disabled = true;
    go.textContent = "Working…";
    const res = await api.call("install", { id: r.id, acknowledged: ack.checked, desktopShortcut });
    $("install-result").replaceChildren(h("div", { class: "setup-card" }, ...(res.lines ?? []).map((l: string) => h("p", {}, l)), res.error && h("p", { class: "setup-warn" }, res.error)));
    await loadStatus();
    box.replaceChildren();
  });
  put(box,
    h("div", { class: "setup-card-head" }, h("h3", {}, verb), suggestion?.install && h("span", { class: "role-badge" }, "suggested by your AI")),
    p.blocked && h("p", { class: "setup-warn" }, p.blocked),
    designsBlock(p.designs),
    h("ul", {}, ...p.steps.map((s: string) => h("li", {}, s))),
    ...p.warnings.map((w: string) => h("p", { class: "setup-warn" }, w)),
    p.needsAcknowledge && h("label", { class: "setup-tick" }, ack, " I understand: I'll restore the backup if this older Qixi can't open my designs."),
    status.system.startsWith("Windows") && h("label", { class: "setup-tick" }, h("input", { type: "checkbox", ...(desktopShortcut ? { checked: true } : {}), change: (e: Event) => { desktopShortcut = (e.target as HTMLInputElement).checked; } }), " Also put a shortcut on the desktop"),
    h("div", { class: "setup-actions" }, go),
  );
}

/** Where the designs go (D0525): only said when a folder is already chosen, else the offered ones and a picker. */
const DESIGNS_KIND: Record<string, string> = { new: "New folder", existing: "Use my designs in", picked: "Folder" };
function designsBlock(d: any) {
  if (d.kept) return h("div", { id: "designs" }, h("p", {}, "Your designs stay in ", h("strong", {}, d.dir), "."));
  const problem = h("p", { class: "setup-warn", hidden: true });
  return h("div", { id: "designs" },
    h("p", {}, "Where should your designs go? Everything you make is kept in this one folder, as files you can browse and back up."),
    h("div", { class: "setup-actions" },
      ...d.options.map((o: any) => h("button", { class: `chip${o.dir === d.dir ? " on" : ""}`, "data-designs": o.dir, click: async () => { designsDir = o.dir; await loadInstall(); } }, `${DESIGNS_KIND[o.kind]}: ${o.dir}`)),
      h("button", { class: "chip", id: "pick-designs", click: async () => {
        const r = await api.call("pickDesigns");
        if (r.dir) {
          designsDir = r.dir;
          await loadInstall();
        } else if (r.error) {
          problem.textContent = r.error;
          problem.hidden = false;
        }
      } }, "Choose another folder…"),
    ),
    problem,
  );
}

// Is there a newer Qixi? (batch 43 a3): asks GitHub only on this click, and only offers the release page.
$("newer-ask").addEventListener("click", async () => {
  const b = $("newer-ask") as HTMLButtonElement;
  b.disabled = true;
  $("newer-answer").replaceChildren(h("p", { class: "muted" }, "Asking GitHub…"));
  try {
    const r = await api.call("newer");
    $("newer-answer").replaceChildren(
      h("p", { "data-state": r.state }, r.message),
      ...(r.page ? [h("div", { class: "setup-actions" }, h("button", { class: "mini", click: () => api.call("openLink", { url: r.page }) }, "Open the release page"))] : []),
    );
  } catch (e) {
    $("newer-answer").replaceChildren(h("p", { class: "setup-warn" }, (e as Error).message));
  }
  b.disabled = false;
});

// ── Extras ───────────────────────────────────────────────────────────────────────────────────────────────────────
async function loadExtras() {
  const list = $("extras");
  list.replaceChildren(h("p", { class: "muted" }, "Looking…"));
  const extras = await api.call("extras");
  list.replaceChildren();
  for (const x of extras) {
    const btn = x.steps.length && !x.blocked && h("button", { class: "primary", click: async (e: Event) => {
      const b = e.target as HTMLButtonElement;
      b.disabled = true;
      const log = $("extras-log");
      log.hidden = false;
      log.textContent = "";
      const r = await api.call("runExtra", { id: x.id });
      log.textContent += `\n${r.message}\n`;
      await loadExtras();
    } }, x.found ? "Install again" : `Install ${x.name}`);
    list.append(h("div", { class: `setup-card${suggested("extras", x.id) ? " setup-suggested" : ""}` },
      h("div", { class: "setup-card-head" }, h("h3", {}, x.name), suggested("extras", x.id) && h("span", { class: "role-badge" }, "suggested by your AI")),
      h("p", { class: "muted" }, x.what),
      h("p", {}, x.found ? `Installed: ${x.found}` : "Not installed"),
      x.blocked && h("p", { class: "setup-warn" }, x.blocked),
      x.steps.length > 0 && h("div", {}, h("div", { class: "muted" }, x.steps.some((s: any) => s.terminal) ? "Runs in a terminal (it asks for your password there):" : "Runs:"), h("pre", { class: "setup-code" }, x.steps.map((s: any) => s.shown).join("\n"))),
      h("div", { class: "setup-actions" }, btn, x.link && h("button", { class: "mini", click: () => api.call("openLink", { url: x.link }) }, "Open the download page")),
    ));
  }
}

// ── Uninstall ────────────────────────────────────────────────────────────────────────────────────────────────────
const ticks = { removeDesigns: false, removeSettings: false };
async function loadUninstall() {
  const box = $("uninstall-plan");
  const p = await api.call("planUninstall", ticks);
  box.replaceChildren();
  if (p.blocked) return void box.append(h("p", { class: "muted" }, p.blocked));
  const tick = (key: "removeDesigns" | "removeSettings", label: string) => h("label", { class: "setup-tick" }, h("input", { type: "checkbox", ...(ticks[key] ? { checked: true } : {}), change: async (e: Event) => { ticks[key] = (e.target as HTMLInputElement).checked; await loadUninstall(); } }), ` ${label}`);
  let armed = false;
  const go = h("button", { class: "primary", id: "uninstall-go" }, "Uninstall Qixi") as HTMLButtonElement;
  go.addEventListener("click", async () => {
    if (!armed && (ticks.removeDesigns || ticks.removeSettings)) {
      armed = true;
      go.textContent = "Yes, uninstall and move them to the trash";
      return;
    }
    go.disabled = true;
    const r = await api.call("uninstall", { id: p.id });
    $("uninstall-result").replaceChildren(h("div", { class: "setup-card" }, ...(r.lines ?? []).map((l: string) => h("p", {}, l)), r.error && h("p", { class: "setup-warn" }, r.error)));
    await loadStatus();
    await loadUninstall();
  });
  box.append(
    h("ul", {}, ...p.steps.map((s: string) => h("li", {}, s))),
    h("ul", { class: "muted" }, ...p.keeps.map((s: string) => h("li", {}, s))),
    tick("removeDesigns", "Also move my designs (the knowledge base) to the trash"),
    tick("removeSettings", "Also move Qixi's settings to the trash"),
    h("div", { class: "setup-actions" }, go),
  );
}

// ── Start ────────────────────────────────────────────────────────────────────────────────────────────────────────
for (const b of document.querySelectorAll<HTMLElement>("[data-go]")) b.addEventListener("click", () => void show(b.dataset.go!));
for (const b of document.querySelectorAll<HTMLElement>("[data-theme-choice]")) b.addEventListener("click", () => void setTheme(b.dataset.themeChoice!));
$("copy-other").addEventListener("click", () => void api.call("copy", { text: $("other-lines").textContent }));
$("use-carried").addEventListener("click", async () => { await api.call("usePayload", { which: "carried" }); await loadInstall(); });
$("pick-payload").addEventListener("click", async () => {
  const r = await api.call("pickPayload");
  if (r.error) $("install-result").replaceChildren(h("p", { class: "setup-warn" }, r.error));
  else await loadInstall();
});
api.onOutput((chunk) => {
  const log = $("extras-log");
  log.hidden = false;
  log.textContent = (log.textContent + chunk).slice(-20_000);
  log.scrollTop = log.scrollHeight;
});
api.onRecommend((r) => {
  suggestion = r;
  void show(page);
});

/** For the smoke test's screenshots (main.ts). */
(window as unknown as { qixiSetupShow: (p: string, t: string) => Promise<void> }).qixiSetupShow = async (p, t) => {
  await setTheme(t);
  await show(p);
};

(async () => {
  let theme = "system";
  try {
    theme = localStorage.getItem(THEME_KEY) ?? "system";
  } catch {
    /* default */
  }
  await setTheme(theme);
  suggestion = await api.call("recommendation");
  await show(await api.call("startPage"));
  document.body.classList.add("setup-ready");
})();
