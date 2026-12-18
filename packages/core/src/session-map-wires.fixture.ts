/** Session facts for the curved-wire tests (D0160): Ben's session with interf_u open on 2026-11-21. */
import type { SessionFacts } from "./session-map.ts";

export const interfU: SessionFacts = {
  at: "2026-11-21T18:00:00Z",
  server: { localOnly: true },
  clients: [
    { connection: "c1", actor: { kind: "human", id: "Ben" }, device: "desktop" },
    { connection: "c2", actor: { kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" }, device: "mcp", app: "claude-code" },
  ],
  chat: { provider: "claude-code", model: "claude-opus-5-5", anthropicHost: "api.anthropic.com", conversations: [{ person: "Ben", running: false }] },
  voice: { configured: true, available: true, running: false, model: "small" },
  unit: {},
  design: { id: "demo/interf_u", name: "interf_u" },
  board: null,
  kicadCli: { installed: true },
};
