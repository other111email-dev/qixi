/**
 * What a conversation stands on (Qixi Q0091): its instructions, sent the same with every request, and what changes
 * between messages (the unit on the bench, the other windows, the "Agent changes" setting), which goes with the
 * person's next message when it changed. In the instructions, a change made a service read the whole conversation
 * again at full price, and Claude 5.6 models refuse the request: their earlier thinking belongs to the
 * instructions it was made with (platform.claude.com, "Prefix checks on thinking blocks").
 */
import type { TurnContext } from "./types.ts";

export class Standing {
  /** The instructions of this conversation, as they were at its first message. */
  system = "";
  private told: { context: string; addons: string } | undefined;

  reset() {
    this.system = "";
    this.told = undefined;
  }

  /** For putting it back when a message is taken out of the conversation again. */
  mark(): () => void {
    const { system, told } = this;
    return () => {
      this.system = system;
      this.told = told;
    };
  }

  /** What goes before the person's words in this message; "" when nothing changed. */
  before(ctx: TurnContext): string {
    const context = ctx.context ?? "", addons = ctx.addons ?? "", was = this.told;
    if (!was) this.system = context && ctx.system.endsWith(`\n\n${context}`) ? ctx.system.slice(0, -context.length - 2) : ctx.system;
    this.told = { context, addons };
    const parts = [
      was && was.addons !== addons ? (addons ? `The add-ons that are on have changed. Their instructions, instead of the earlier ones:\n${addons}` : "The add-ons whose instructions you were given are off now: those instructions no longer apply.") : "",
      context !== (was?.context ?? "") ? context || "What Qixi told you here earlier no longer applies." : "",
    ].filter(Boolean);
    return parts.length ? `[From Qixi, not written by the person: how things stand now, instead of what it said before]\n${parts.join("\n\n")}\n[End of Qixi's note]` : "";
  }
}
