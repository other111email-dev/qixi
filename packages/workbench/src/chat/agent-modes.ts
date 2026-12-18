/**
 * The design-changes setting's words (Zhinü D0380, renamed in batch 22 N, D0435; named "Design changes: auto / propose"
 * in Qixi Q0015, Ben 2026-12-08: "i would keep zhinu electrical design modes as "auto" and "propose""), so it never reads
 * like Claude Code's own mode menu beside it. The stored values stay "direct" and "propose"; only the words change.
 */
export type AgentMode = "propose" | "direct";

export const AGENT_MODES: { value: AgentMode; label: string; line: string }[] = [
  { value: "direct", label: "Auto", line: "The agent's changes are kept as made, labelled AI and unverified, and can be undone." },
  { value: "propose", label: "Propose", line: "The agent proposes, you accept." },
];

export const agentModeInfo = (mode: AgentMode) => AGENT_MODES.find((m) => m.value === mode) ?? AGENT_MODES[0]!;
