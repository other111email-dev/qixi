/**
 * Whom a chat's words go to (Qixi Q0420), so that its person can be asked once before they first do: the maker by the address the
 * calls are made to, never by what somebody called the AI. Nothing where the address is this computer's or its own network's, for then
 * nothing leaves it. A name with a domain can't be told from the internet's without asking for it, so such a one is asked about.
 */
import type { AiAsk, ChatConfig } from "@zhinu/core";
import { DEFAULT_CONFIG } from "@zhinu/agent";
import { homeHost, internetIp } from "./address.ts";
import { anthropicUrl } from "./calls.ts";

const MAKERS: { at: RegExp; id: string; name: string }[] = [
  { at: /(^|\.)(anthropic\.com|claude\.com|claude\.ai)$/, id: "anthropic", name: "Anthropic" },
  { at: /(^|\.)(openai\.com|chatgpt\.com)$/, id: "openai", name: "OpenAI" },
  { at: /(^|\.)(googleapis\.com|google\.com)$/, id: "google", name: "Google" },
];
/** Ollama runs these on its own servers, though the address asked is this computer's: "gpt-oss:120b-cloud", "kimi:cloud". */
const OLLAMA_CLOUD = /[:-]cloud$/i;

export function goesTo(url: string, model = ""): AiAsk | undefined {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return { id: url.slice(0, 200), name: url.slice(0, 200) }; // it will hardly work; if it does, somebody was asked
  }
  // A server's neighbours with addresses of the internet are other people's, so such an address is always asked about.
  if (homeHost(host) && !internetIp(host.replace(/^\[|\]$/g, ""))) return OLLAMA_CLOUD.test(model.trim()) ? { id: "ollama", name: "Ollama", way: "its cloud, which runs this model" } : undefined;
  const m = MAKERS.find((x) => x.at.test(host));
  return m ? { id: m.id, name: m.name } : { id: host, name: host };
}

/** This computer's own choice (chat.json) and the image model beside it. */
export function computerGoesTo(c: ChatConfig): AiAsk | undefined {
  if (c.provider === "openai-compatible") return goesTo(c.baseUrl ?? DEFAULT_CONFIG.baseUrl!, c.model);
  const to = goesTo(anthropicUrl());
  return to && c.provider === "claude-code" ? { ...to, way: "Claude Code" } : to;
}
/** The maker of the AI on a person's own computer (Qixi Connect). */
export const connectGoesTo = (ai: string, name: string): AiAsk => ({ ...(ai === "codex" ? { id: "openai", name: "OpenAI" } : ai === "antigravity" ? { id: "google", name: "Google" } : { id: ai, name }), way: `${name} on your computer` });
/** Somebody's agent in a room: which AI is behind it only its person knows. */
export const agentGoesTo = (p: { name: string; person?: string | undefined }, own: boolean): AiAsk => ({ id: `agent:${p.person ?? p.name.toLowerCase()}`, name: own ? "your own agent" : `${p.name}'s agent`, way: own ? "a program you connected, and the maker of its AI" : "a program of theirs, and the maker of its AI" });
