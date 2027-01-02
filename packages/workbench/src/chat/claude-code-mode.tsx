/**
 * Claude Code's mode for this chat (Qixi Q0015: Ask, Accept edits, Auto, Plan), in the panel that opens from the
 * model's name (batch 50 item 5, Q0087). The chat hands it down, so the model form shows it beside Claude Code's other
 * settings and Settings → Chat and models, which is no chat, doesn't. New chats start in Settings → Agents' mode.
 */
import { said } from "@zhinu/core/words";
import { CLAUDE_CODE_MODES, claudeCodeModeInfo, type ClaudeCodeMode } from "@zhinu/core";
import { createContext, useContext } from "react";

export interface ChatClaudeCode {
  mode: ClaudeCodeMode;
  set(m: ClaudeCodeMode): void;
}

export const ChatClaudeCodeCtx = createContext<ChatClaudeCode | undefined>(undefined);

export function ClaudeCodeModeField() {
  const c = useContext(ChatClaudeCodeCtx);
  if (!c) return null;
  return (
    <label>
      Claude Code in this chat
      <select value={c.mode} onChange={(e) => c.set(e.target.value as ClaudeCodeMode)} aria-label="Claude Code mode" title={`${claudeCodeModeInfo(c.mode).line} Changed at once, for this chat; new chats start in Settings → Agents' mode.`}>
        {CLAUDE_CODE_MODES.map((m) => <option key={m.value} value={m.value}>{said(m.label)}: {said(m.line)}</option>)}
      </select>
    </label>
  );
}
