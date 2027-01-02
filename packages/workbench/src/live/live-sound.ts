/**
 * A buzzer's sound in the browser (D0533): the pitches the live run found on its pins (`LivePart.sound`), played with
 * Web Audio. Only the pitch follows the program. How loud a real buzzer is and what it sounds like aren't simulated: the
 * volume is the person's, the tone is a plain square wave.
 *
 * Off until the person turns it on, each time the page is loaded. Silent at Pause, when its window goes and when the tab
 * is hidden.
 */
import type { LiveState } from "@zhinu/core";

/** It plays this much behind the run (s), so that the next state is here before it is needed: states come 20 times a second. */
const LAG = 0.15;
/** The run and the sound may drift apart by this much (s) before the sound jumps to the run. */
const DRIFT = 0.1;
/** Without a new state for this long (ms) it falls silent: the connection went, or the run hangs. */
const QUIET_MS = 500;
/** The square wave's own level at full volume, well below what clips when several buzzers sound. A choice. */
const LEVEL = 0.2;

interface Voice { osc: OscillatorNode; gate: GainNode; upTo: number }

export interface SoundSettings { on: boolean; volume: number; muted: boolean }
/** What was chosen on this page, kept while windows come and go. Never changed in place: `subscribe` below tells of a new one. */
let settings: SoundSettings = { on: false, volume: 0.5, muted: false };
export const soundSettings = (): SoundSettings => settings;

export class LiveSoundPlayer {
  private ctx: AudioContext | undefined;
  private out: GainNode | undefined;
  /** What really goes out, for tests and for looking: it is in the graph after the volume. */
  analyser: AnalyserNode | undefined;
  private voices = new Map<string, Voice>();
  private run: string | undefined;
  /** Audio time minus simulated time. */
  private offset = 0;
  private last = 0;
  private quiet: ReturnType<typeof setTimeout> | undefined;
  private readonly hidden = () => {
    if (document.hidden) this.silence();
  };

  constructor() {
    document.addEventListener("visibilitychange", this.hidden);
  }

  /** From a click: browsers let sound start only then. */
  set(s: Partial<SoundSettings>): void {
    settings = { ...settings, ...s };
    if (!settings.on) return this.silence();
    this.ready();
    this.out!.gain.setTargetAtTime(settings.muted ? 0 : settings.volume * LEVEL, this.ctx!.currentTime, 0.01);
  }

  private ready(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.out = this.ctx.createGain();
      this.out.gain.value = settings.muted ? 0 : settings.volume * LEVEL;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 8192;
      this.out.connect(this.analyser).connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  /** Each state of the run, as it comes. */
  feed(s: LiveState | null): void {
    if (!settings.on || document.hidden || s?.status !== "playing") return this.silence();
    const sounds = Object.entries(s.parts).flatMap(([ref, p]) => (p.sound ? [[ref, p.sound] as const] : []));
    if (!sounds.length) return this.silence();
    const ctx = this.ready(), now = ctx.currentTime, want = now + LAG - s.t;
    // Another run, or gone back in it, or the run slower or faster than the clock: line up again. The oscillators go
    // on meanwhile, so a held note doesn't click.
    const again = this.run !== s.id || s.t < this.last - 1e-6 || Math.abs(want - this.offset) > DRIFT;
    if (again) this.offset = want;
    this.run = s.id;
    this.last = s.t;
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => this.silence(), QUIET_MS);
    for (const [ref, sound] of sounds) {
      let v = this.voices.get(ref);
      if (!v) {
        const osc = ctx.createOscillator(), gate = ctx.createGain();
        osc.type = "square";
        gate.gain.value = 0;
        osc.connect(gate).connect(this.out!);
        osc.start();
        this.voices.set(ref, (v = { osc, gate, upTo: NaN }));
      }
      // Silence it had planned was taken back: the next note was only lower, and has begun earlier than that.
      const undone = Number.isFinite(v.upTo) && !sound.tones.some((x) => x.t === v.upTo);
      if (again || undone || Number.isNaN(v.upTo)) {
        // What sounds now is the newest tone begun by now; what was planned after it is planned anew.
        const at = sound.tones.filter((x) => x.t + this.offset <= now).at(-1);
        v.osc.frequency.cancelScheduledValues(now);
        v.gate.gain.cancelScheduledValues(now);
        this.tone(v, at?.hz ?? 0, now);
        v.upTo = at?.t ?? -Infinity;
      }
      for (const x of sound.tones) {
        if (x.t <= v.upTo) continue;
        this.tone(v, x.hz, Math.max(now, x.t + this.offset));
        v.upTo = x.t;
      }
      // The same tone, measured over more periods since: its pitch is known better now.
      if (sound.hz > 0 && Math.abs(v.osc.frequency.value - sound.hz) < sound.hz * 0.02) v.osc.frequency.setValueAtTime(sound.hz, Math.max(now, v.upTo + this.offset));
    }
  }

  private tone(v: Voice, hz: number, at: number): void {
    // Half a sampling rate is the most it can play; higher isn't heard anyway.
    if (hz > 0 && hz < this.ctx!.sampleRate / 2) {
      v.osc.frequency.setValueAtTime(hz, at);
      v.gate.gain.setValueAtTime(1, at);
    } else v.gate.gain.setValueAtTime(0, at);
  }

  /** At once, with whatever was planned. */
  silence(): void {
    clearTimeout(this.quiet);
    for (const v of this.voices.values()) {
      v.osc.stop();
      v.osc.disconnect();
      v.gate.disconnect();
    }
    this.voices.clear();
    this.run = undefined;
  }

  /** Buzzers sounding now, and the pitch each is set to, as the audio graph has it. */
  playing(): Record<string, number> {
    return Object.fromEntries([...this.voices].filter(([, v]) => v.gate.gain.value > 0).map(([r, v]) => [r, v.osc.frequency.value]));
  }

  close(): void {
    this.silence();
    document.removeEventListener("visibilitychange", this.hidden);
    void this.ctx?.close();
    this.ctx = undefined;
  }
}

type Listen = (f: (s: LiveState | null) => void) => () => void;
interface SoundUser { seen: boolean; off(): void }
/**
 * The page's one player. Several rows can show the sound's buttons for the same run (the Code window and the Plot): one of
 * them feeds it, so a buzzer sounds once, and volume and Mute are the same in all. Silent while none of them is on screen,
 * since nobody could then turn it off.
 */
class PageSound {
  player: LiveSoundPlayer | undefined;
  private users: SoundUser[] = [];
  private readonly told = new Set<() => void>();

  /** `seen`: call it when this row comes on screen or goes. */
  join(listen: Listen): { seen(on: boolean): void; leave(): void } {
    const player = (this.player ??= new LiveSoundPlayer());
    const u: SoundUser = { seen: true, off: listen((s) => { if (this.users.find((x) => x.seen) === u) player.feed(s); }) };
    this.users.push(u);
    const quiet = () => { if (!this.users.some((x) => x.seen)) player.silence(); };
    return {
      seen: (on) => { u.seen = on; quiet(); },
      leave: () => {
        u.off();
        this.users = this.users.filter((x) => x !== u);
        quiet();
        if (this.users.length) return;
        player.close();
        this.player = undefined;
      },
    };
  }
  set(s: Partial<SoundSettings>): void {
    this.player?.set(s);
    for (const f of this.told) f();
  }
  readonly subscribe = (f: () => void): (() => void) => (this.told.add(f), () => void this.told.delete(f));
}
export const pageSound = new PageSound();
