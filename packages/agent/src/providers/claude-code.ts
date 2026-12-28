/**
 * Claude Code as a chat provider (D0027, D0155). One Claude Code CLI process
 * per chat (`claude -p --input-format stream-json`), with Zhinü's MCP bridge as
 * its only MCP server: each message goes in on stdin as a stream-json user
 * message and the turn ends on the `result` line, the way the Claude desktop
 * app runs its sessions. The process is restarted (resuming the same Claude
 * Code conversation) when what it was started with changes, after it was idle
 * a while, or after it died. It works
 * in the repo, so it reads AGENTS.md and the project knowledge base like a
 * Claude Code session in a terminal. Uses the person's own Claude Code login;
 * Zhinü never sees credentials.
 *
 * Claude Code is proprietary and optional (D0009): Zhinü works without it.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { cliMode, type ClaudeCodeMode, withoutKbEnv } from "@zhinu/core";
import type { ChatImage, ChatModel, PermissionReply, TurnContext } from "./types.ts";

export interface ClaudeCodeOptions {
  model: string;
  /** Repository the session works in (its CLAUDE.md / AGENTS.md apply). */
  cwd: string;
  /** The MCP bridge command line (Zhinü's tools), with the agent's identity in its args. None: no tools at all (describing an image, D0144). */
  mcp?: { command: string; args: string[]; env?: Record<string, string> };
  access: "read" | "edit";
  /** Extra instructions appended to Claude Code's own system prompt. */
  appendSystemPrompt: string;
  /**
   * A chat with all of Claude Code (Qixi Q0015): its own tools as well as Zhinü's, its permission mode (read when the
   * process starts; a change restarts it, resuming the conversation), and its permission prompts sent to the host
   * (`--permission-prompts host`) for the chat's cards. Absent: Zhinü's tools only, nothing that would ask (an image
   * model, D0144; the provider before Q0015).
   */
  full?: { mode: () => ClaudeCodeMode; settings: () => object };
  /** Qixi runs on a server (Q0059): what is said about Claude Code says that it is the server's. */
  onServer?: boolean;
}

/** On a server its owner may have meant the Claude Code of the computer they sit at (Ben, 2026-12-27). */
const NOT_YOURS = 'To use the one on your own computer, click the model under the chat\'s box and pick "My own coding agent".';

/** Why Claude Code didn't start. */
export function cantStart(why: string, onServer = false): string {
  return onServer
    ? `Couldn't start Claude Code on this server (${why}). "This server's own" runs on the server, not on your computer. ${NOT_YOURS} To have it on the server too, install it there: npm install -g @anthropic-ai/claude-code`
    : `Couldn't start Claude Code (${why}). Is it installed? npm install -g @anthropic-ai/claude-code`;
}

/** The `claude` executable: $ZHINU_CLAUDE_BIN, else next to this Node (nvm global install), else on PATH. */
export function claudeBinary(): string {
  if (process.env.ZHINU_CLAUDE_BIN) return process.env.ZHINU_CLAUDE_BIN;
  const local = join(dirname(process.execPath), "claude");
  return existsSync(local) ? local : "claude";
}

/**
 * Claude Code's environment for a chat turn. Claude Code connects MCP servers
 * without waiting by default, so with a slow-starting bridge (Node loading
 * Zhinü's TypeScript on a busy computer) the first reply could go out before
 * Zhinü's tools were there, and the agent said "my connection to Zhinü has
 * dropped" without having called a tool (the `test` chat, 2026-11-20).
 * MCP_CONNECTION_NONBLOCKING=false makes it wait for the bridge (tried with
 * Claude Code 2.1.322 and a server that answers after 6 s); MCP_TIMEOUT
 * gives the bridge 30 s to start. The person's own settings win.
 * ZHINU_KB / ZHINU_WORKSPACE are left out (D0467): the Qixi server sets ZHINU_KB to the person's knowledge
 * base, and a test the agent runs that isolates itself with only one of the two names would open it. The
 * agent reaches the knowledge base through the MCP bridge, which needs neither.
 */
export function claudeEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { MCP_CONNECTION_NONBLOCKING: "false", MCP_TIMEOUT: "30000", ...withoutKbEnv(env) };
}

export function claudeCodeStatus(): Promise<{ installed: boolean; loggedIn: boolean; version?: string }> {
  return new Promise((resolve) => {
    execFile(claudeBinary(), ["auth", "status"], { timeout: 10000 }, (err, stdout) => {
      if (err && !stdout) return resolve({ installed: false, loggedIn: false });
      let loggedIn = false;
      try {
        loggedIn = !!(JSON.parse(stdout) as { loggedIn?: boolean }).loggedIn;
      } catch {
        /* older CLI: unknown format */
      }
      execFile(claudeBinary(), ["--version"], { timeout: 10000 }, (_e, v) => resolve({ installed: true, loggedIn, ...(v ? { version: v.trim() } : {}) }));
    });
  });
}

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean };
type Line =
  | { type: "system"; subtype: string; session_id?: string; model?: string }
  | { type: "assistant" | "user"; message: { content: Block[] | string } }
  | { type: "result"; is_error?: boolean; result?: string; session_id?: string; terminal_reason?: string }
  | { type: "control_request"; request_id: string; request: { subtype: string; tool_name?: string; input?: unknown; description?: string; decision_reason?: string; title?: string } }
  | { type: "control_cancel_request"; request_id: string }
  | { type: "control_response" | "rate_limit_event" | "stream_event" };

/** Claude Code's own words when its login is missing or lapsed ("Not logged in · Please run /login", "Invalid API key", an expired OAuth token). */
const LOGIN_TROUBLE = /\bnot logged in\b|please run \/login\b|\binvalid api key\b|\boauth token (has )?(expired|been revoked)\b|\bauthentication_error\b|\b401\b[^\n]{0,40}\b(unauthori[sz]ed|authentication)\b|\bcredentials? (are |is )?(missing|invalid|expired)\b/i;

/**
 * What the chat says when Claude Code's login lapsed (batch 28 e2): Claude Code's own line ("Not logged in · Please run
 * /login") names a command of its terminal app, which the chat can't run, so say in words where to log in. Undefined
 * when `text` isn't about the login.
 */
export function loginHelp(text: string | undefined, onServer = false): string | undefined {
  if (!text || !LOGIN_TROUBLE.test(text)) return undefined;
  return `Claude Code ${onServer ? "on this server " : ""}isn't logged in, so the chat can't answer (it said: "${text.trim().slice(0, 200)}"). To log in: open a terminal on ${onServer ? "the server" : "this computer"}, run \`claude auth login\` (or start \`claude\` and type /login) and finish the sign-in in the browser it opens. Then send your message again: the chat picks up the new login. Settings → Model shows whether Claude Code is signed in, and lets you pick another model meanwhile.${onServer ? ` ${NOT_YOURS}` : ""}`;
}

/** Claude Code's short stand-in reply when it isn't logged in: it's said again, in words, by the `result` line's error. */
const isLoginReply = (text: string) => text.length < 120 && /^(not logged in|invalid api key)/i.test(text.trim());

const resultText = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((x: { text?: string }) => x.text ?? "").join("\n") : JSON.stringify(c);

/** How long a chat's `claude` may sit idle before it is stopped (a few hundred MB each on a 15 GB laptop). The next message resumes it. */
const idleMs = () => Number(process.env.ZHINU_CLAUDE_IDLE_MS) || 15 * 60_000;
/** After Stop, how long the interrupt may take before the process is killed (the next message resumes). */
const INTERRUPT_GRACE_MS = 5000;

/** Changes when the person logs in or out of Claude Code (Linux/Windows keep the login in this file; macOS in the keychain, not seen here). */
function loginStamp(): string {
  try {
    return String(statSync(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), ".credentials.json")).mtimeMs);
  } catch {
    return "";
  }
}

interface Turn {
  ctx: TurnContext;
  resolve(): void;
  reject(e: Error): void;
  interrupted: boolean;
  /** Claude Code's "Not logged in" stand-in reply, held back for the error that says it in words. */
  login?: string;
  timer?: ReturnType<typeof setTimeout>;
  onAbort(): void;
}

interface Proc {
  child: ChildProcess;
  /** What it was started with besides the fixed options: the changing system context and the login. */
  key: string;
  stderr: string;
  turn?: Turn;
  /** Permission prompts waiting for the person (Qixi Q0015), by Claude Code's request id. */
  asks: Map<string, AbortController>;
}

/**
 * What goes after Claude Code's own system prompt: Zhinü's fixed instructions, then the add-on prompt sections
 * (D0225; dropping them is why Niulang's chat asked for a Zhinü design, batch 11 item 7, D0258), then the
 * changing context (the unit on the bench, what is open in Niulang).
 */
export function appendedPrompt(fixed: string, ctx: Pick<TurnContext, "addons" | "context">): string {
  return [fixed, ctx.addons, ctx.context].filter((x) => !!x).join("\n\n");
}

export class ClaudeCodeModel implements ChatModel {
  private sessionId?: string;
  private proc?: Proc;
  private idle?: ReturnType<typeof setTimeout>;
  private opts: ClaudeCodeOptions;
  /** How many `claude` processes this conversation has started. */
  starts = 0;

  constructor(opts: ClaudeCodeOptions) {
    this.opts = opts;
  }

  reset() {
    this.close();
    this.sessionId = undefined;
  }

  /** Stop the process; the conversation is kept and the next message resumes it. */
  close() {
    clearTimeout(this.idle);
    const p = this.proc;
    if (!p) return;
    this.proc = undefined;
    p.child.stdin?.end(); // between turns Claude Code exits by itself when its input ends
    if (p.turn) p.child.kill("SIGINT");
    const hard = setTimeout(() => p.child.kill("SIGKILL"), 5000);
    hard.unref?.();
    p.child.once("close", () => clearTimeout(hard));
  }

  conversationId() {
    return this.sessionId;
  }

  resume(id: string) {
    if (this.sessionId === id) return;
    this.close();
    this.sessionId = id;
  }

  /** Whether a process is running for this chat now. */
  get alive() {
    return !!this.proc;
  }

  private start(key: string, ctx: TurnContext): Proc {
    const mcpConfig = JSON.stringify({ mcpServers: this.opts.mcp ? { zhinu: { type: "stdio", command: this.opts.mcp.command, args: this.opts.mcp.args, ...(this.opts.mcp.env ? { env: this.opts.mcp.env } : {}) } } : {} });
    const full = this.opts.full;
    const args = [
      "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
      "--model", this.opts.model,
      "--mcp-config", mcpConfig, "--strict-mcp-config",
      // Zhinü's tools never ask. A full chat (Q0015) has Claude Code's own tools too; what would ask comes to the chat
      // as a card (host). Otherwise anything that would ask is refused (nobody is there to answer).
      ...(this.opts.mcp ? ["--allowedTools", "mcp__zhinu"] : ["--tools", ""]),
      "--permission-prompts", full && this.opts.mcp ? "host" : "none",
      ...(full && this.opts.mcp
        ? [
            "--permission-mode", cliMode(full.mode()), "--settings", JSON.stringify(full.settings()),
            // Only the person's own settings and Zhinü's (review fix 6): a knowledge base's .claude/settings.json
            // (allow rules, a default mode, hooks) isn't loaded, and -p skips the trust question that would have asked.
            "--setting-sources", "user",
          ]
        : this.opts.access === "edit" ? ["--permission-mode", "acceptEdits"] : []),
      "--append-system-prompt", appendedPrompt(this.opts.appendSystemPrompt, ctx),
      ...(this.sessionId ? ["--resume", this.sessionId] : []),
    ];
    const child = spawn(claudeBinary(), args, { cwd: this.opts.cwd, stdio: ["pipe", "pipe", "pipe"], env: claudeEnv() });
    this.starts++;
    const p: Proc = { child, key, stderr: "", asks: new Map() };
    child.stdin!.on("error", () => undefined); // it died: "close" says so
    child.stderr!.on("data", (d) => (p.stderr = (p.stderr + String(d)).slice(-4000)));
    child.on("error", (e) => this.ended(p, new Error(cantStart(e.message, this.opts.onServer))));
    child.on("close", (code) => this.ended(p, new Error(`Claude Code exited with code ${code}${p.stderr ? `: ${p.stderr.trim().slice(-400)}` : ""}`)));
    createInterface({ input: child.stdout! }).on("line", (raw) => this.line(p, raw));
    return p;
  }

  /** The process is gone: a turn still open ends (quietly if it was stopped). */
  private ended(p: Proc, err: Error) {
    if (this.proc === p) this.proc = undefined;
    const t = p.turn;
    if (!t) return;
    p.turn = undefined;
    this.settle(t, p);
    if (t.interrupted || t.ctx.signal.aborted) t.resolve();
    else t.reject(err);
  }

  private settle(t: Turn, p: Proc) {
    // Cards still up are taken back: the turn is over (their windows drop the buttons).
    for (const a of p.asks.values()) a.abort();
    p.asks.clear();
    clearTimeout(t.timer);
    t.ctx.signal.removeEventListener("abort", t.onAbort);
  }

  private line(p: Proc, raw: string) {
    let line: Line;
    try {
      line = JSON.parse(raw) as Line;
    } catch {
      return;
    }
    if (line.type === "system" && line.subtype === "init" && line.session_id) this.sessionId = line.session_id;
    if (line.type === "control_request" && line.request?.subtype === "can_use_tool") return void this.permission(p, line);
    if (line.type === "control_cancel_request") {
      p.asks.get(line.request_id)?.abort();
      p.asks.delete(line.request_id);
      return;
    }
    const t = p.turn;
    if (!t) return;
    const quiet = t.interrupted || t.ctx.signal.aborted;
    if ((line.type === "assistant" || line.type === "user") && Array.isArray(line.message.content)) {
      for (const b of line.message.content) {
        if (b.type === "text" && b.text && line.type === "assistant") {
          if (isLoginReply(b.text)) t.login = b.text; // said once, in words, when the turn ends
          else t.ctx.emit({ type: "text", text: b.text });
        }
        else if (b.type === "tool_use") t.ctx.emit({ type: "tool_call", id: b.id!, name: b.name!.replace(/^mcp__zhinu__/, ""), args: b.input });
        else if (b.type === "tool_result") t.ctx.emit({ type: "tool_result", id: b.tool_use_id!, text: resultText(b.content), isError: !!b.is_error });
      }
    } else if (line.type === "result") {
      if (line.session_id) this.sessionId = line.session_id;
      const failed = line.is_error || line.terminal_reason === "api_error";
      // A text reply already went out as "assistant"; only errors need saying here (not the one a Stop causes).
      const said = line.result || t.login;
      if ((failed || t.login) && !quiet) t.ctx.emit({ type: "error", text: loginHelp(said, this.opts.onServer) ?? (said || "Claude Code reported an error") });
      p.turn = undefined;
      this.settle(t, p);
      t.resolve();
      // Logged out or the login expired: start afresh next time, so a new login is picked up.
      if ((failed || t.login) && !quiet && LOGIN_TROUBLE.test(said ?? "")) this.close();
      else if (this.proc === p) {
        clearTimeout(this.idle);
        this.idle = setTimeout(() => this.close(), idleMs());
        this.idle.unref?.();
      }
    }
  }

  /**
   * Claude Code asks (`--permission-prompts host`, Qixi Q0015): the host's card answers; with no host to ask, or the
   * turn gone, it's refused. An allow sends the input back unchanged (Claude Code runs a call only as it was asked).
   */
  private permission(p: Proc, line: Extract<Line, { type: "control_request" }>) {
    const id = line.request_id, r = line.request;
    const reply = (answer: PermissionReply) => {
      p.asks.delete(id);
      const response = answer.behavior === "allow" ? { behavior: "allow", updatedInput: r.input ?? {} } : { behavior: "deny", message: answer.message };
      if (this.proc === p) p.child.stdin!.write(`${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: id, response } })}\n`);
    };
    const t = p.turn;
    if (!t?.ctx.askPermission) return reply({ behavior: "deny", message: "Nobody can answer permission prompts here." });
    const ac = new AbortController();
    p.asks.set(id, ac);
    const reason = [r.description, r.decision_reason].filter((x) => !!x).join(" · ") || undefined;
    t.ctx.askPermission({ tool: r.tool_name ?? "tool", input: r.input, ...(reason ? { reason } : {}) }, ac.signal).then(
      (a) => (ac.signal.aborted ? undefined : reply(a)),
      (e: Error) => (ac.signal.aborted ? undefined : reply({ behavior: "deny", message: e.message })),
    );
  }

  send(said: string, ctx: TurnContext, images: ChatImage[] = []): Promise<void> {
    if (this.proc?.turn) return Promise.reject(new Error("Still answering the previous message"));
    clearTimeout(this.idle);
    const key = JSON.stringify([ctx.addons ?? "", ctx.context ?? "", loginStamp(), this.opts.full?.mode() ?? ""]);
    if (this.proc && this.proc.key !== key) this.close(); // the add-ons, the context, the login or the mode changed: fixed at start
    let p: Proc;
    try {
      p = this.proc ??= this.start(key, ctx);
    } catch (e) {
      return Promise.reject(e as Error);
    }
    return new Promise<void>((resolve, reject) => {
      const t: Turn = {
        ctx,
        resolve,
        reject,
        interrupted: false,
        // Stop ends the turn, not the chat: Claude Code's interrupt; killed (and resumed next time) if it doesn't stop.
        onAbort: () => {
          t.interrupted = true;
          p.child.stdin!.write(`${JSON.stringify({ type: "control_request", request_id: `stop-${Date.now()}`, request: { subtype: "interrupt" } })}\n`);
          t.timer = setTimeout(() => {
            if (this.proc === p) this.proc = undefined;
            p.child.kill("SIGINT");
          }, INTERRUPT_GRACE_MS);
        },
      };
      p.turn = t;
      ctx.signal.addEventListener("abort", t.onAbort, { once: true });
      const content = [...images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.data } })), { type: "text", text: said }];
      p.child.stdin!.write(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
    });
  }
}
