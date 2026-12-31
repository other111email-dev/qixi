/**
 * Whom a chat's words go to (Qixi Q0420), so that its person can be asked once before they first do: the maker by the address the
 * calls are made to, never by what somebody called the AI. Nothing where the address is this computer's or its own network's, for then
 * nothing leaves it. A name with a domain can't be told from the internet's without asking for it, so such a one is asked about.
 */
import { isIP } from "node:net";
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

/** An IPv6 address of this computer or its own network. Those that carry an IPv4 address lead where that one is, and any other isn't home. */
function homeV6(ip: string): boolean {
  if (/^::1?$/.test(ip) || /^f[cd]|^fe[89ab]/.test(ip)) return true;
  const mapped = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(ip); // as URL writes ::ffff:10.0.0.1
  if (!mapped) return false;
  const n = parseInt(mapped[1]!, 16) * 65536 + parseInt(mapped[2]!, 16);
  return !internetIp([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join("."));
}

export function goesTo(url: string, model = ""): AiAsk | undefined {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return { id: url.slice(0, 200), name: url.slice(0, 200) }; // it will hardly work; if it does, somebody was asked
  }
  const ip = host.replace(/^\[|\]$/g, "");
  // A server's neighbours with addresses of the internet are other people's, so such an address is always asked about.
  if (isIP(ip) === 6 ? homeV6(ip) : homeHost(host) && !internetIp(ip)) return OLLAMA_CLOUD.test(model.trim()) ? { id: "ollama", name: "Ollama", way: "its cloud, which runs this model" } : undefined;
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
export const connectGoesTo = (ai: string, name: string): AiAsk => ({ ...(ai === "codex" ? { id: "openai", name: "OpenAI" } : ai === "antigravity" ? { id: "google", name: "Google" } : ai === "claude" ? { id: "anthropic", name: "Anthropic" } : { id: ai, name }), way: `${name} on your computer` });
export const agentService = (person: string): string => `agent:${person}`;
/** Somebody's agent in a room: which AI is behind it only its person knows. */
export const agentGoesTo = (p: { name: string; person?: string | undefined }, own: boolean): AiAsk => ({ id: agentService(p.person ?? p.name.toLowerCase()), name: own ? "your own agent" : `${p.name}'s agent`, way: own ? "a program you connected, and the maker of its AI" : "a program of theirs, and the maker of its AI" });
