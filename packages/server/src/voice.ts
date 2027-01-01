/**
 * Voice input (D0036): speech-to-text on this machine with faster-whisper,
 * run as a Python worker that keeps the model loaded. Optional: configured in
 * ~/.config/zhinu/voice.json (or $ZHINU_CONFIG_DIR):
 *   { "python": "/path/to/venv/bin/python3", "model": "base", "downloadRoot": "/path/to/models", "language": "en" }
 * Without it, voice is simply unavailable; everything else works.
 *
 * Cloud speech-to-text (D0145) is the other engine: chosen in `speech.json`
 * ({ engine: "local" | "cloud" | "off", cloud: { provider, model, … } }), the
 * person's own key in `speech-keys.json` (0600, the OS keychain in the
 * desktop app, like distributor keys, D0101). Without speech.json the engine
 * is local Whisper when voice.json is there, else off.
 *
 * On a server (Qixi Q0520) QIXI_SPEECH names one such voice.json for every knowledge base; everybody may speak there
 * while Whisper runs on the server itself, a cloud engine is its owner's alone. The worker ends when nobody has spoken for
 * a while: each knowledge base has its own, of about 0.4 GB.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { type DataRoute, isLocalHost, type SpeechProviderId, type VoiceSettings, type VoiceStatus } from "@zhinu/core";
import { z } from "zod";
import { PartKeyStore, type SecretBox } from "./parts/keys.ts";
import { SPEECH_PROVIDERS, speechHost, transcribeCloud } from "./speech.ts";
import type { SpokenWord } from "@zhinu/core";

const SettingsSchema = z.object({
  engine: z.enum(["local", "cloud", "off"]),
  cloud: z.object({ provider: z.enum(["openai", "groq", "openai-compatible"]), model: z.string().max(100).optional(), baseUrl: z.url().optional(), language: z.string().max(10).optional() }).optional(),
});

export interface VoiceConfig {
  python: string;
  model?: string;
  downloadRoot?: string;
  /** Fixed language (faster), or omit to detect. */
  language?: string;
  threads?: number;
}

const WORKER = fileURLToPath(new URL("../voice/whisper_worker.py", import.meta.url));
/** What a clip said, and each word's time when asked (D0165). */
type Heard = { text: string; language: string; seconds: number; words?: SpokenWord[] };
const MAX_BYTES = 4 * 1024 * 1024; // ~ a few minutes of compressed speech
/** A local clip's length, how many wait at once, and how long the model stays loaded unused. Chosen, not measured. */
const MOST_SECONDS = 180, MOST_WAITING = 8, IDLE_MS = 15 * 60_000;
/** After it failed, others may try again: their next words start it anew. */
const AGAIN_MS = 60_000;
/** What the person who spoke can do something about; anything else is for whoever runs this Qixi. */
class ForSpeaker extends Error {}

export class VoiceHost {
  private config?: VoiceConfig;
  private worker?: ChildProcess;
  private ready?: Promise<void>;
  private pending = new Map<number, { resolve(v: Heard): void; reject(e: Error): void }>();
  private nextId = 1;
  private error?: string;
  private settingsFile: string;
  private saved?: VoiceSettings;
  private keys: PartKeyStore<SpeechProviderId>;
  private cloudError?: string;

  constructor(configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"), box?: SecretBox) {
    try {
      this.config = JSON.parse(readFileSync(join(configDir, "voice.json"), "utf8")) as VoiceConfig;
    } catch {
      try {
        this.config = process.env["QIXI_SPEECH"] ? (JSON.parse(readFileSync(process.env["QIXI_SPEECH"], "utf8")) as VoiceConfig) : undefined;
      } catch {
        this.config = undefined;
      }
    }
    this.settingsFile = join(configDir, "speech.json");
    try {
      const p = SettingsSchema.safeParse(JSON.parse(readFileSync(this.settingsFile, "utf8")));
      if (p.success) this.saved = p.data as VoiceSettings;
    } catch {
      this.saved = undefined;
    }
    this.keys = new PartKeyStore<SpeechProviderId>(configDir, box, "speech-keys.json");
  }

  /** The engine in use: as chosen, else local Whisper when it's set up, else off. */
  settings(): VoiceSettings {
    return this.saved ?? { engine: this.config ? "local" : "off" };
  }

  configure(settings: VoiceSettings, key: string | null | undefined, now: string): void {
    const s = SettingsSchema.parse(settings) as VoiceSettings;
    if (s.engine === "cloud" && !s.cloud) throw new Error("Choose a cloud provider");
    if (s.cloud?.provider === "openai-compatible" && !s.cloud.baseUrl) throw new Error("Give the server's address for an OpenAI-compatible speech provider");
    const provider = s.cloud?.provider;
    if (provider && key) this.keys.set(provider, { apiKey: key.trim() }, now);
    else if (provider && key === null) this.keys.remove(provider);
    this.saved = s;
    this.cloudError = undefined;
    mkdirSync(dirname(this.settingsFile), { recursive: true });
    writeFileSync(this.settingsFile, `${JSON.stringify(s, null, 2)}\n`);
  }

  /** Where audio goes now (D0145). */
  route(): DataRoute {
    const s = this.settings();
    if (s.engine === "cloud" && s.cloud) {
      const host = speechHost(s.cloud.provider, s.cloud.baseUrl);
      const local = isLocalHost(host);
      return { where: local ? "local" : "cloud", label: SPEECH_PROVIDERS.find((p) => p.id === s.cloud!.provider)!.label, ...(local ? {} : { host }), allowed: true };
    }
    if (s.engine === "local") return { where: "local", label: process.env["QIXI_SERVER"] === "1" ? "Whisper on this Qixi's own server" : "Whisper on this computer", allowed: true };
    return { where: "off", label: "off", allowed: true };
  }

  /** `allowed`: whether the asking person has agreed to send audio to the route's host. */
  status(allowed: (host: string) => boolean = () => true): VoiceStatus {
    const s = this.settings();
    const c = this.config;
    const local = c ? { configured: true, available: !this.error, model: c.model ?? "base", ...(this.error ? { error: this.error } : {}) } : { configured: false, available: false };
    const route = this.route();
    if (route.host) route.allowed = allowed(route.host);
    const cloud = s.cloud
      ? { provider: s.cloud.provider, model: s.cloud.model || SPEECH_PROVIDERS.find((p) => p.id === s.cloud!.provider)!.defaultModel, host: speechHost(s.cloud.provider, s.cloud.baseUrl), keySet: this.keys.has(s.cloud.provider), ...(s.cloud.baseUrl ? { baseUrl: s.cloud.baseUrl } : {}), ...(s.cloud.language ? { language: s.cloud.language } : {}), ...(this.cloudError ? { lastError: this.cloudError } : {}) }
      : undefined;
    const base = { engine: s.engine, route, local, ...(cloud ? { cloud } : {}), providers: SPEECH_PROVIDERS };
    const howTo = "Turn voice on in Model settings → Voice: local Whisper (set up ~/.config/zhinu/voice.json, see D0036) or a cloud speech-to-text provider with your own key.";
    if (s.engine === "off") return { ...base, available: false, error: "Voice is off.", hint: howTo };
    if (s.engine === "local") {
      if (!c) return { ...base, available: false, error: "Voice isn't set up (no ~/.config/zhinu/voice.json).", hint: howTo };
      return { ...base, available: !this.error, model: c.model ?? "base", ...(this.error ? { error: this.error } : {}) };
    }
    const needsKey = cloud && cloud.provider !== "openai-compatible" && !cloud.keySet;
    if (needsKey) return { ...base, available: false, error: `No API key for ${cloud!.provider} yet.`, hint: "Add your key in Model settings → Voice." };
    return { ...base, available: true, model: cloud!.model };
  }

  /** For somebody who isn't the owner: whether they can speak here, and nothing of how it is set up. */
  statusForOthers(): VoiceStatus {
    const s = this.settings();
    if (s.engine !== "local" || !this.config) return { engine: "off", route: { where: "off", label: "off", allowed: true }, local: { configured: false, available: false }, providers: [], available: false };
    const ok = !this.error || Date.now() - this.failedAt >= AGAIN_MS;
    return { engine: "local", route: this.route(), local: { configured: true, available: ok }, providers: [], available: ok, ...(ok ? {} : { error: "Speech doesn't work on this Qixi at the moment.", hint: "Its admin can see why." }) };
  }

  /** What the session map shows (D0078): the settings that matter, not the Python path. */
  info(): { configured: boolean; available: boolean; running: boolean; model?: string; threads?: number; language?: string; error?: string; engine: VoiceSettings["engine"]; cloud?: { label: string; host: string; model: string; where: "local" | "cloud"; error?: string } } {
    const c = this.config;
    const st = this.status();
    const r = this.route();
    const engine = st.engine;
    const cloud = st.cloud && engine === "cloud" ? { label: r.label, host: st.cloud.host, model: st.cloud.model, where: r.where === "cloud" ? ("cloud" as const) : ("local" as const), ...(st.cloud.lastError ? { error: st.cloud.lastError } : !st.available && st.error ? { error: st.error } : {}) } : undefined;
    if (!c) return { configured: false, available: false, running: false, engine, ...(cloud ? { cloud } : {}) };
    return { configured: true, available: !this.error, running: !!this.worker, model: c.model ?? "base", threads: c.threads ?? 4, ...(c.language ? { language: c.language } : {}), ...(this.error ? { error: this.error } : {}), engine, ...(cloud ? { cloud } : {}) };
  }

  /** Start the worker (loads the model); resolves when it's ready. */
  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const c = this.config;
    if (!c) return Promise.reject(new Error(this.status().error));
    this.ready = new Promise((resolve, reject) => {
      const args = [WORKER, "--model", c.model ?? "base", "--threads", String(c.threads ?? 4), "--offline", ...(c.downloadRoot ? ["--download-root", c.downloadRoot] : [])];
      const w = spawn(c.python, args, { stdio: ["pipe", "pipe", "pipe"] });
      this.worker = w;
      let stderr = "";
      w.stderr!.on("data", (d) => (stderr = (stderr + String(d)).slice(-2000)));
      w.on("error", (e) => fail(`Couldn't start ${c.python}: ${e.message}`));
      w.on("exit", (code) => fail(`Voice worker stopped (code ${code})${stderr ? `: ${stderr.trim().split("\n").at(-1)}` : ""}`));
      const fail = (msg: string) => {
        if (this.worker !== w) return; // ended because nobody spoke, or another runs already
        this.error = msg;
        this.failedAt = Date.now();
        this.worker = undefined;
        this.ready = undefined;
        for (const p of this.pending.values()) p.reject(new Error(msg));
        this.pending.clear();
        reject(new Error(msg));
      };
      createInterface({ input: w.stdout! }).on("line", (line) => {
        let msg: { ready?: boolean; error?: string; id?: number; text?: string; language?: string; seconds?: number; words?: SpokenWord[] };
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.ready === true) {
          this.error = undefined;
          resolve();
        } else if (msg.ready === false) fail(msg.error ?? "model didn't load");
        else if (msg.id !== undefined) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) p?.reject(/^That was over \d+ seconds/.test(msg.error) ? new ForSpeaker(msg.error) : new Error(msg.error));
          else p?.resolve({ text: msg.text ?? "", language: msg.language ?? "", seconds: msg.seconds ?? 0, ...(msg.words ? { words: msg.words } : {}) });
        }
      });
    });
    return this.ready;
  }

  /** Warm up in the background (so the first phrase doesn't wait for the model). */
  warm(): void {
    if (this.config && this.settings().engine === "local") (this.used(), this.start().catch(() => undefined));
  }

  private failedAt = 0;
  /** How many clips of each person are being written down or wait. */
  private speaking = new Map<string, number>();
  private idle?: ReturnType<typeof setTimeout>;
  /** The model is given back when it isn't used; the next to speak loads it again. */
  private used(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.pending.size) return this.used();
      const w = this.worker;
      this.worker = undefined;
      this.ready = undefined;
      w?.kill();
    }, IDLE_MS);
    this.idle.unref();
  }

  /** `who`: whose words; each has one clip written down and one that waits. `owner`: they may read what went wrong. */
  async transcribe(audioBase64: string, mime: string, words = false, who?: string, owner = true): Promise<Heard> {
    if (who === undefined) return this.hear(audioBase64, mime, words);
    const mine = this.speaking.get(who) ?? 0;
    if (mine >= 2) throw new Error("What you said before is still being written down: a moment, please");
    if ([...this.speaking.values()].reduce((a, b) => a + b, 0) >= MOST_WAITING) throw new Error("Many people are speaking here just now: try again in a moment");
    this.speaking.set(who, mine + 1);
    try {
      return await this.hear(audioBase64, mime, words);
    } catch (e) {
      throw owner || e instanceof ForSpeaker ? e : new Error("Speech doesn't work on this Qixi at the moment. Its admin can see why.");
    } finally {
      const left = this.speaking.get(who)! - 1;
      if (left) this.speaking.set(who, left);
      else this.speaking.delete(who);
    }
  }
  private async hear(audioBase64: string, mime: string, words: boolean): Promise<Heard> {
    const audio = Buffer.from(audioBase64, "base64");
    if (audio.length > MAX_BYTES) throw new ForSpeaker("Recording too long");
    const s = this.settings();
    if (s.engine === "off") throw new Error(this.status().hint ?? "Voice is off");
    if (s.engine === "cloud" && s.cloud) {
      const st = this.status();
      try {
        const key = this.keys.get(s.cloud.provider)?.apiKey;
        const r = await transcribeCloud({ provider: s.cloud.provider, model: st.cloud!.model, ...(s.cloud.baseUrl ? { baseUrl: s.cloud.baseUrl } : {}), ...(s.cloud.language ? { language: s.cloud.language } : {}), ...(key ? { key } : {}), ...(words ? { words } : {}) }, audio, mime);
        this.cloudError = undefined;
        return r;
      } catch (e) {
        this.cloudError = (e as Error).message;
        throw e;
      }
    }
    this.used();
    await this.start();
    const dir = mkdtempSync(join(tmpdir(), "zhinu-voice-"));
    const ext = mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : mime.includes("mp4") ? "m4a" : "webm";
    const path = join(dir, `clip.${ext}`);
    writeFileSync(path, audio);
    try {
      const id = this.nextId++;
      const result = new Promise<Heard>((resolve, reject) => this.pending.set(id, { resolve, reject }));
      this.worker!.stdin!.write(`${JSON.stringify({ id, path, language: this.config?.language ?? null, most: MOST_SECONDS, ...(words ? { words } : {}) })}\n`);
      return await result;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  stop(): void {
    clearTimeout(this.idle);
    this.worker?.kill();
  }
}
