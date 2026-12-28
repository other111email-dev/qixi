/**
 * Sharing the scope on this person's own desk (Qixi Q0116): this page holds the USB device, answers the server's
 * questions one at a time through the list in bench-guard.ts, and stops when told, when the page goes, when the
 * connection to Qixi goes, or when the scope does. One for the page, apart from any window: closing Lab doesn't end it,
 * so what is shown in the top bar (SharingNow) says it is on. Nothing starts it but a press.
 */
import type { LabWhoMay, LabAsk, LabScopeSettings, LabShared, SessionClient } from "@zhinu/core";
import { useSyncExternalStore } from "react";
import { scopeSharing } from "../scope-sharing.ts";
import { isDso2000, mayChangeHere, mayPass, settingInWords } from "./bench-guard.ts";
import { BenchProblem, systemOf, TMC_FILTERS, type UsbDevice, usbHere, UsbTmc } from "./usb-tmc.ts";

export interface Sharing {
  state: "off" | "connecting" | "on";
  share?: LabShared;
  /** Why the last try or share ended, for the person whose scope it is. */
  problem?: { text: string; line?: string; lineDoes?: string; details?: string };
  /** What was refused last, and how often: a server that asks for more than it may shows here. */
  refused?: { cmd: string; why: string; times: number };
  /** Settings that somebody else changed, or an AI, newest first. */
  changes?: { who: string; what: string; at: number }[];
}

let now: Sharing = { state: "off" };
let current: Holder | undefined;
const listeners = new Set<() => void>();
const set = (s: Sharing) => {
  now = s;
  scopeSharing(s.state === "on");
  for (const l of listeners) l();
};
export const useSharing = (): Sharing => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => now);

/** Why this browser can't hold a scope, in a sentence with what to do; undefined: it can. */
export function cantShareHere(): string | undefined {
  if (usbHere()) return undefined;
  if (!window.isSecureContext) return "Browsers only let a page use USB on a secure address. Open this Qixi at its https:// address, then connect your scope.";
  return "This browser can't reach USB instruments (Firefox and Safari don't offer it). Open this page in Chrome or Edge on the computer your scope is plugged into. Watching works in every browser.";
}

/** Scopes this browser let this page use before, still plugged in: they need a press, not the browser's list again. */
export async function allowedBefore(): Promise<UsbDevice[]> {
  const list = await usbHere()?.getDevices().catch(() => []);
  return (list ?? []).filter((d) => d.configurations.some((c) => c.interfaces.some((i) => i.alternates.some((a) => a.interfaceClass === 0xfe && a.interfaceSubclass === 3))));
}

const b64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
};
const problemOf = (e: unknown): NonNullable<Sharing["problem"]> =>
  e instanceof BenchProblem ? { text: e.message, details: e.details, ...(e.line ? { line: e.line } : {}), ...(e.lineDoes ? { lineDoes: e.lineDoes } : {}) } : { text: (e as Error).message, details: `${(e as Error).name}: ${(e as Error).message}` };

class Holder {
  readonly client: SessionClient;
  readonly usb: UsbTmc;
  id?: string;
  /** Who may, as this tab holds it: what passes follows this, and the server can only take away from it. */
  access: LabWhoMay = { see: "me", people: [], change: [] };
  private you?: string;
  /** The instrument said itself that it is a scope the list of settings was made for. Until then none passes. */
  private known = false;
  private choices = 0;
  private failures = 0;
  private over = false;
  private off: (() => void)[] = [];
  /** The device's last trouble, with its raw words. */
  lastProblem?: BenchProblem;
  constructor(client: SessionClient, usb: UsbTmc) {
    this.client = client;
    this.usb = usb;
    this.off.push(client.on("labAsk", (q) => void this.answer(q)));
    this.off.push(client.on("labShared", (e) => {
      if (e.ended && e.ended.id === this.id) return this.finish(e.ended.text);
      const mine = e.shares.find((s) => s.id === this.id);
      if (mine && now.state === "on") this.told(mine);
    }));
    void client.closed.then(() => this.finish("The connection to Qixi went, so your scope isn't shared any more. Press Connect a scope to share it again."));
    const unplugged = (e: { device: UsbDevice }) => e.device === usb.device && this.stop("unplugged", "The scope was unplugged or switched off, so it isn't shared any more.");
    const usbs = usbHere();
    usbs?.addEventListener("disconnect", unplugged);
    this.off.push(() => usbs?.removeEventListener("disconnect", unplugged));
    const left = () => this.stop("stopped");
    window.addEventListener("pagehide", left);
    this.off.push(() => window.removeEventListener("pagehide", left));
  }

  /** What the server holds now. It may have taken somebody off (removed here, or may only look now), never put one on. */
  told(share: LabShared): void {
    this.id = share.id;
    this.you ??= share.you;
    if (share.access) this.access = { ...share.access, change: share.access.change.filter((id) => this.access.change.includes(id)) };
    set({ ...now, state: "on", share: { ...share, access: this.access } });
  }

  async choose(access: LabWhoMay): Promise<void> {
    const n = ++this.choices;
    this.access = access; // at once here, whatever becomes of the call
    if (now.share) set({ ...now, share: { ...now.share, access } });
    const held = await this.client.call("lab.shared.access", { id: this.id!, access });
    if (n !== this.choices || this.over || !now.share) return;
    this.access = { ...held, change: held.change.filter((id) => access.change.includes(id)) };
    set({ ...now, share: { ...now.share, access: this.access } });
  }

  private async answer(q: LabAsk): Promise<void> {
    if (this.over) return;
    const say = (a: { text?: string; bytes?: string; error?: string }) => void this.client.call("lab.shared.answer", { share: q.share, ask: q.ask, ...a }).catch(() => undefined);
    if (q.kind === "alive") return say({});
    let pass = mayPass(q.kind, q.cmd, mayChangeHere(q.who, this.you, this.access.change));
    if (pass.ok && pass.setting && !this.known) pass = { ok: false, why: "this instrument didn't say it is a scope whose settings may be changed here" };
    if (!pass.ok) {
      const cmd = String(q.cmd).slice(0, 80);
      if (now.state !== "off") set({ ...now, refused: { cmd, why: pass.why, times: (now.refused?.times ?? 0) + 1 } });
      return say({ error: `The bench refused "${cmd}": ${pass.why}` });
    }
    const ms = Math.min(Math.max(500, Number(q.timeoutMs) || 3000), 10_000);
    try {
      if (q.kind === "write") {
        await this.usb.write(q.cmd, ms);
        if (q.who && (q.who.id !== this.you || q.who.agent)) {
          const name = q.who.id === this.you ? "You" : q.who.name;
          set({ ...now, changes: [{ who: q.who.agent ? `${name}, through the AI` : name, what: settingInWords(q.cmd), at: Date.now() }, ...(now.changes ?? [])].slice(0, 20) });
        }
        say({});
      } else {
        const b = await this.usb.ask(q.cmd, ms);
        if (/^\*IDN\?$/i.test(q.cmd)) this.known = isDso2000(new TextDecoder().decode(b));
        say(q.kind === "text" ? { text: new TextDecoder().decode(b) } : { bytes: b64(b) });
      }
      this.failures = 0;
    } catch (e) {
      if (e instanceof BenchProblem) this.lastProblem = e;
      say({ error: (e as Error).message });
      // The scope doesn't come back: a share that never answers isn't one.
      if (++this.failures >= 4 && this.id) this.stop("no answer", (e as Error).message);
    }
  }

  stop(why: "stopped" | "unplugged" | "no answer", text?: string): void {
    if (this.over) return;
    if (this.id) void this.client.call("lab.shared.stop", { id: this.id, why }).catch(() => undefined);
    this.finish(text);
  }

  finish(text?: string): void {
    if (this.over) return;
    this.over = true;
    for (const f of this.off) f();
    void this.usb.close();
    if (current === this) {
      current = undefined;
      set({ state: "off", ...(text ? { problem: { text, ...(this.lastProblem ? { details: this.lastProblem.details } : {}) } } : {}) });
    }
  }
}

/** On a press: the browser's own list (or `device`, allowed before), then share what was picked. */
export async function shareScope(client: SessionClient, device?: UsbDevice): Promise<LabShared | undefined> {
  if (now.state !== "off") return undefined;
  const usb = usbHere();
  if (!usb) return void set({ state: "off", problem: { text: cantShareHere()! } });
  set({ state: "connecting" });
  let holder: Holder | undefined;
  try {
    let d = device;
    if (!d) {
      try {
        d = await usb.requestDevice({ filters: TMC_FILTERS });
      } catch (e) {
        if ((e as Error).name !== "NotFoundError") throw new BenchProblem("the browser's list", "The browser didn't show its list of USB devices. Reload the page and press Connect a scope again.", e);
        throw new BenchProblem("the browser's list", "No scope was chosen. If yours wasn't in the browser's list: is it on, and plugged into this computer by its USB device port (the square one, usually at the back)?", e);
      }
    }
    const tmc = await UsbTmc.open(d, systemOf(navigator.userAgent));
    holder = current = new Holder(client, tmc);
    const share = await client.call("lab.shared.start", {});
    if (current !== holder) return undefined; // unplugged or left meanwhile
    now = { state: "on" };
    holder.told(share);
    return share;
  } catch (e) {
    const p = problemOf(e), raw = holder?.lastProblem?.details;
    if (holder && current !== holder) return undefined; // it said why already
    holder?.finish();
    set({ state: "off", problem: { ...p, ...(raw ? { details: raw } : {}) } });
    return undefined;
  }
}

export const stopSharing = (): void => current?.stop("stopped");
/** Who sees this page's scope and who may change it, from now on. */
export const chooseWho = (access: LabWhoMay): Promise<void> => current?.id ? current.choose(access) : Promise.resolve();
export const peopleToChoose = (client: SessionClient) => (current?.id ? client.call("lab.shared.people", { id: current.id }) : Promise.resolve([]));
export const changeScope = (client: SessionClient, id: string, settings: LabScopeSettings) => client.call("lab.shared.setup", { id, settings });
