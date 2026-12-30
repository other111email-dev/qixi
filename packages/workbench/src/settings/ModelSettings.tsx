/**
 * Chat and models (Zhinü D0025, D0144, D0145), moved out of Zhinü's chat in batch 12 item 13 (Zhinü D0295) so
 * Settings in both tools and the chat's "Model settings" show one form: the chat model (Claude Code, a local
 * model, Anthropic), who looks at images, and speech to text. Saved on the computer the session runs on
 * (`chat.configure`, `voice.configure`, engineers only, Zhinü D0069): it applies to everyone using that server.
 */
import type { ChatConfig, ChatStatus, ImageModelConfig, SessionClient, VoiceSettings, VoiceStatus } from "@zhinu/core";
import { useEffect, useState } from "react";
import { ClaudeCodeModeField } from "../chat/claude-code-mode.tsx";
import { ownModelSaved } from "../chat/own-status.ts";

const PROVIDERS: { id: ChatConfig["provider"]; label: string }[] = [
  { id: "claude-code", label: "Claude Code (your Claude login)" },
  { id: "openai-compatible", label: "Local model (Ollama, llama.cpp, vLLM, LM Studio…)" },
  { id: "anthropic", label: "Anthropic Claude (cloud)" },
];

/** The voice settings as a draft, from the status. */
const voiceDraftOf = (v: VoiceStatus): VoiceSettings => ({ engine: v.engine, ...(v.cloud ? { cloud: { provider: v.cloud.provider, model: v.cloud.model, ...(v.cloud.baseUrl ? { baseUrl: v.cloud.baseUrl } : {}), ...(v.cloud.language ? { language: v.cloud.language } : {}) } } : {}) });

export interface ModelSettingsProps {
  client: Pick<SessionClient, "call">;
  /** After a save: the new chat status (and voice status when voice was saved). */
  onSaved?(chat: ChatStatus, voice?: VoiceStatus): void;
  /** A Cancel button (the chat's inline form); Settings has none. */
  onCancel?(): void;
  /** Engineers change these (Zhinü D0069); others see them. */
  canChange?: boolean;
}

/** The whole form, always of this computer's own setup (chat.json), whatever AI the person picked for their chat: provider and model, Images, Voice, Save. Loads its own status. */
export function ModelSettingsForm({ client, onSaved, onCancel, canChange = true }: ModelSettingsProps) {
  const [status, setStatus] = useState<ChatStatus>();
  const [draft, setDraft] = useState<ChatConfig>();
  const [voiceOk, setVoiceOk] = useState<VoiceStatus>();
  const [voiceDraft, setVoiceDraft] = useState<VoiceSettings>();
  const [voiceKey, setVoiceKey] = useState("");
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState("");
  useEffect(() => {
    let live = true;
    client.call("chat.status", { computer: true }).then((s) => live && (setStatus(s), setDraft(s.config)), (e: Error) => live && setError(e.message));
    client.call("voice.status", {}).then((v) => live && (setVoiceOk(v), setVoiceDraft(voiceDraftOf(v))), () => undefined);
    return () => { live = false; };
  }, [client]);
  // chat.status never waits for Claude Code (Q0054): while it is being checked, ask again shortly for its answer.
  const checking = !!status?.claudeCode.checking;
  useEffect(() => {
    if (!checking) return;
    let live = true;
    const t = setTimeout(() => client.call("chat.status", { computer: true }).then((s) => live && setStatus((old) => (old ? { ...old, claudeCode: s.claudeCode } : s)), () => undefined), 1000);
    return () => { live = false; clearTimeout(t); };
  }, [client, checking, status]);
  if (!draft || !status) return error ? <p className="muted" role="alert">{error}</p> : <p className="muted">Loading…</p>;
  const save = async () => {
    try {
      let v: VoiceStatus | undefined;
      if (voiceDraft) {
        v = await client.call("voice.configure", { settings: voiceDraft, ...(voiceKey ? { key: voiceKey } : {}) });
        setVoiceOk(v);
        setVoiceKey("");
      }
      const s = await client.call("chat.configure", { config: draft });
      setStatus(s);
      setDraft(s.config);
      setError(undefined);
      setSaved("Saved.");
      ownModelSaved();
      onSaved?.(s, v);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
    {/* A chat's own mode is its person's to choose, also where the form itself is not theirs to change. */}
    {!canChange && draft.provider === "claude-code" && <ClaudeCodeModeField />}
    <fieldset className="settings-form" disabled={!canChange} aria-label="Chat and models">
      <label>
        Provider
        <select value={draft.provider} onChange={(e) => setDraft({ ...draft, provider: e.target.value as ChatConfig["provider"], model: e.target.value === "openai-compatible" ? "" : "claude-opus-5-5" })}>
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </label>
      {draft.provider === "openai-compatible" ? (
        <>
          <label>
            Server
            <input value={draft.baseUrl ?? ""} onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} placeholder="http://localhost:11434/v1" spellCheck={false} />
          </label>
          <p className="muted">
            {status.local.ok ? `Reachable · ${status.local.models.length} models` : `Not reachable${status.local.error ? ` (${status.local.error})` : ""}. Start Ollama (port 11434) or llama-server (8080), then save to check again.`}
            
          </p>
          <label>
            Model
            {status.local.models.length > 0 ? (
              <select value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })}>
                <option value="">Choose…</option>
                {status.local.models.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            ) : (
              <input value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} placeholder="e.g. qwen3:8b" spellCheck={false} />
            )}
          </label>
          <p className="muted">Pick a model that supports tool calling. Small models work but make more mistakes.</p>
        </>
      ) : draft.provider === "claude-code" ? (
        <>
          <label>
            Model
            <input value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} spellCheck={false} />
          </label>
          <label>
            Access
            <select value={draft.claudeCodeAccess ?? "read"} onChange={(e) => setDraft({ ...draft, claudeCodeAccess: e.target.value as "read" | "edit" })}>
              <option value="read">Read the repo + Zhinü tools</option>
              <option value="edit">Also edit files in the repo</option>
            </select>
          </label>
          {canChange && <ClaudeCodeModeField />}
          <p className="muted">
            {status.claudeCode.checking && !status.claudeCode.installed
              ? "Checking Claude Code…"
              : !status.claudeCode.installed
              ? status.onServer
                ? 'Claude Code isn\'t installed on this server (npm install -g @anthropic-ai/claude-code there). You add the one on your own computer in "Your account", with "Add an AI…".'
                : "Claude Code isn't installed where Zhinü runs (npm install -g @anthropic-ai/claude-code)."
              : status.claudeCode.loggedIn
                ? `Claude Code ${status.claudeCode.version ?? ""} · signed in.`
                : `Claude Code is installed but not signed in. In a terminal${status.onServer ? " on the server" : ""}, run \`claude auth login\`, then save again.`}{" "}
            Runs Claude Code in the Zhinü repo, connected to this session. It reads AGENTS.md like a terminal session. When it needs your permission it asks on a card in the chat.
          </p>
        </>
      ) : (
        <>
          <label>
            Model
            <input value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} spellCheck={false} />
          </label>
          <label>
            Effort
            <select value={draft.effort ?? "medium"} onChange={(e) => setDraft({ ...draft, effort: e.target.value as NonNullable<ChatConfig["effort"]> })}>
              {["low", "medium", "high", "xhigh", "max"].map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </select>
          </label>
          <p className="muted">
            {status.anthropic.credentials === "env"
              ? "Credentials found in the environment."
              : "No key in the environment. Run `ant auth login` (or set ANTHROPIC_API_KEY) where Zhinü runs, then restart Zhinü. Zhinü never asks for or stores keys."}{" "}
            Costs money per message. Server-side fallbacks are on: if the model declines a request, Anthropic retries it on a fallback model, and the chat says so.
          </p>
        </>
      )}
      <ImagesSettings draft={draft} setDraft={setDraft} status={status} />
      {voiceDraft && voiceOk && <VoiceSettingsForm draft={voiceDraft} setDraft={setVoiceDraft} status={voiceOk} keyText={voiceKey} setKey={setVoiceKey} />}
      {error && <p className="muted" role="alert">{error}</p>}
      <div className="chat-settings-actions">
        <button onClick={() => void save()}>Save</button>
        {onCancel && <button onClick={() => { setDraft(status.config); onCancel(); }}>Cancel</button>}
        {saved && !error && <span className="muted" role="status">{saved}</span>}
      </div>
    </fieldset>
    </>
  );
}

const IMAGE_CHOICES: { via: ImageModelConfig["via"]; label: string }[] = [
  { via: "chat", label: "The chat model itself" },
  { via: "claude-code", label: "Claude in the cloud, with your Claude Code sign-in" },
  { via: "anthropic", label: "Claude in the cloud, with an Anthropic API key" },
  { via: "openai-compatible", label: "A local vision model (Ollama, llama.cpp, vLLM…)" },
  { via: "none", label: "None: plain code only (QR codes, barcodes, photo date)" },
];

/** Model settings → Images (D0144): which model sees the person's own images. */
function ImagesSettings({ draft, setDraft, status }: { draft: ChatConfig; setDraft: (c: ChatConfig) => void; status: ChatStatus }) {
  const im = draft.images ?? { via: "chat" as const };
  const set = (x: ImageModelConfig) => setDraft({ ...draft, images: x });
  return (
    <fieldset className="chat-settings-group" aria-label="Images">
      <legend>Images</legend>
      <label>
        Who looks at images you add
        <select value={im.via} onChange={(e) => {
          const via = e.target.value as ImageModelConfig["via"];
          set({ via, ...(via === "claude-code" || via === "anthropic" ? { model: "claude-opus-5-5" } : via === "openai-compatible" ? { model: "", baseUrl: draft.baseUrl ?? "http://localhost:11434/v1" } : {}) });
        }}>
          {IMAGE_CHOICES.map((c) => <option key={c.via} value={c.via}>{c.label}</option>)}
        </select>
      </label>
      {(im.via === "claude-code" || im.via === "anthropic" || im.via === "openai-compatible") && (
        <label>
          Image model
          <input value={im.model ?? ""} onChange={(e) => set({ ...im, model: e.target.value })} placeholder={im.via === "openai-compatible" ? "e.g. qwen2.5vl:7b, llama3.2-vision" : "claude-opus-5-5"} spellCheck={false} />
        </label>
      )}
      {im.via === "openai-compatible" && (
        <label>
          Server
          <input value={im.baseUrl ?? ""} onChange={(e) => set({ ...im, baseUrl: e.target.value })} placeholder="http://localhost:11434/v1" spellCheck={false} />
        </label>
      )}
      <p className="muted">
        {im.via === "chat"
          ? "Images go to the chat model with your message. A model that can't see gets only what plain code read (QR codes, barcodes, the photo's date)."
          : im.via === "none"
            ? "No model sees your images: QR codes, barcodes and the photo's date are read by plain code and go with the message."
            : "This model writes a description of each image (what it shows, text and part numbers it can read) for the chat model, labelled as written by it."}{" "}
        {status.images?.where === "cloud" ? `Now: images go to ${status.images.host} (cloud); you're asked once before the first one leaves.` : status.images?.where === "local" ? "Now: images stay on this computer." : ""}
      </p>
    </fieldset>
  );
}

/** Model settings → Voice (D0145): local Whisper, a cloud provider with your own key, or off. */
function VoiceSettingsForm({ draft, setDraft, status, keyText, setKey }: { draft: VoiceSettings; setDraft: (v: VoiceSettings) => void; status: VoiceStatus; keyText: string; setKey: (k: string) => void }) {
  const cloud = draft.cloud ?? { provider: "openai" as const };
  const prov = status.providers.find((p) => p.id === cloud.provider);
  return (
    <fieldset className="chat-settings-group" aria-label="Voice">
      <legend>Voice</legend>
      <label>
        Speech to text
        <select value={draft.engine} onChange={(e) => setDraft({ ...draft, engine: e.target.value as VoiceSettings["engine"], ...(e.target.value === "cloud" && !draft.cloud ? { cloud: { provider: "openai" } } : {}) })}>
          <option value="local">Whisper on this computer{status.local.configured ? "" : " (not set up)"}</option>
          <option value="cloud">A cloud speech-to-text provider (your own key)</option>
          <option value="off">Off</option>
        </select>
      </label>
      {draft.engine === "cloud" && (
        <>
          <label>
            Provider
            <select value={cloud.provider} onChange={(e) => setDraft({ ...draft, cloud: { provider: e.target.value as NonNullable<VoiceSettings["cloud"]>["provider"] } })}>
              {status.providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          {cloud.provider === "openai-compatible" && (
            <label>
              Server
              <input value={cloud.baseUrl ?? ""} onChange={(e) => setDraft({ ...draft, cloud: { ...cloud, baseUrl: e.target.value } })} placeholder="https://whisper.example.lan/v1" spellCheck={false} />
            </label>
          )}
          <label>
            Model
            <input value={cloud.model ?? ""} onChange={(e) => setDraft({ ...draft, cloud: { ...cloud, model: e.target.value } })} placeholder={prov?.defaultModel} spellCheck={false} />
          </label>
          <label>
            API key
            <input type="password" autoComplete="off" value={keyText} onChange={(e) => setKey(e.target.value)} placeholder={status.cloud?.provider === cloud.provider && status.cloud.keySet ? "saved (type to replace)" : "paste your key"} spellCheck={false} />
          </label>
          <p className="muted">{prov?.note} The key stays on this computer (speech-keys.json, or the OS keychain in the desktop app); Zhinü never shows it again.{status.cloud?.lastError ? ` Last problem: ${status.cloud.lastError}` : ""}</p>
        </>
      )}
      {draft.engine === "local" && <p className="muted">{status.local.configured ? `Whisper ${status.local.model ?? "base"} on this computer; works offline.` : "Not set up: needs faster-whisper and ~/.config/zhinu/voice.json (see D0036)."}</p>}
    </fieldset>
  );
}
