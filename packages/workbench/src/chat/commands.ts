/**
 * A message is a command when it starts with "/" and a letter, right at the start (Zhinü D0137). Two ways
 * to send such text to the model instead (D0148): start with "//" ("//usr/share is empty?" is sent as
 * "/usr/share is empty?"), or put a space before the "/". Shared in batch 9 (D0227).
 */
export const isChatCommand = (raw: string) => /^\/[a-z]/i.test(raw.replace(/^[\r\n]+/, "").trimEnd());

/** What goes to the model for a message that isn't a command: trimmed, and a leading "//" becomes "/". */
export const modelText = (raw: string) => {
  const t = raw.trim();
  return t.startsWith("//") ? t.slice(1) : t;
};

/** The command's name as counted (D0148), e.g. "/unit"; undefined when it isn't one. */
export const commandName = (raw: string) => /^\/([a-z-]+)/i.exec(raw.trim())?.[1]?.toLowerCase();
