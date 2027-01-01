/**
 * Settings in the hotkey index (`?`; find a command folded into it, D0373): "settings", "add-ons", "model", "key strip"… open the
 * window at the right section. No key of their own (the long tail lives here, Ben: "it'll start becoming
 * like emacs lol"). Both tools register them (Zhinü D0295, Niulang D0047).
 */
import { ACCOUNT_TITLE, openAccount } from "../account/account-open.ts";
import type { CommandDef } from "../commands/registry.ts";
import { keyStripHidden, setKeyStripHidden } from "../commands/registry.ts";
import { setViewCubeShown, viewCubeShown } from "../shell/view-cube-shown.ts";
import { settingsSection } from "./model.ts";
import { reportAsk } from "./problem.ts";

/** `open()` shows the tool's Settings window (it reads `settingsSection` for where). */
/**
 * `o.sessionMap`: the tool has no key of its own for the session map (Zhinü), so it gets an entry here, shown while
 * the add-on is on (batch 22 O, D0437; review b22). Niulang lists its Ctrl+Alt+S key instead.
 */
export function settingsCommands(open: () => void, o: { sessionMap?: () => boolean } = {}): CommandDef[] {
  const at = (section: string | undefined) => () => { settingsSection.ask(section); open(); };
  return [
    { id: "settings.open", title: "Settings", words: ["preferences", "options", "configure", "features", "clock", "24 hour", "12 hour"], where: "Settings", run: at(undefined) },
    { id: "account.open", title: ACCOUNT_TITLE, words: ["account", "profile", "sign out", "google", "github", "my ais", "knowledge bases", "devices", "download"], where: "Settings", run: () => openAccount() },
    { id: "settings.addons", title: "Turn add-ons on or off", words: ["features", "modules", "plugins", "add-ons"], where: "Settings", run: at("addons") },
    { id: "settings.chat", title: "Choose the chat model", words: ["ai", "model", "provider", "ollama", "claude", "voice", "images"], where: "Settings", run: at("chat") },
    { id: "settings.hotkeys", title: "Change keys", words: ["hotkeys", "shortcuts", "rebind", "keyboard"], where: "Settings", run: at("hotkeys") },
    { id: "settings.keyStrip", title: "Show or hide the key strip", words: ["key strip", "strip", "hints"], where: "Settings", run: () => setKeyStripHidden(!keyStripHidden()) },
    // On or off for this kind of screen; off on a phone unless switched on (batch 50 item 16).
    { id: "settings.viewCube", title: "View cube", words: ["cube", "axes", "axis", "orientation", "3d", "show", "hide"], where: "3D view", kind: "view", run: () => setViewCubeShown(!viewCubeShown()) },
    ...(o.sessionMap ? [{ id: "settings.sessionMap", title: "Session map", words: ["session", "who is connected", "models", "what leaves this computer", "privacy", "cloud"], where: "Settings", run: at("session-map"), hidden: () => !o.sessionMap!() }] : []),
    { id: "settings.companion", title: "Companion settings", words: ["breaks", "night", "weather", "pet"], where: "Settings", run: at("companion") },
    // About and the licence list (batch 39 n3): "uses Open CASCADE Technology", the licence texts, offline.
    { id: "settings.about", title: "About and licences", words: ["about", "licences", "licenses", "licence", "license", "agpl", "gpl", "source", "source code", "version", "credits", "open source", "third-party", "notices", "open cascade", "occt", "newer", "update", "upgrade", "release"], where: "Settings", run: at("about") },
    // "Report a problem" (batch 43 a4): About, with the report's text already shown.
    { id: "settings.report", title: "Report a problem", words: ["bug", "issue", "crash", "error", "broken", "feedback", "support", "github"], where: "Settings", run: () => { reportAsk.ask(); at("about")(); } },
  ];
}
