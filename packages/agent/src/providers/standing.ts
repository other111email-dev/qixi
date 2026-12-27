/**
 * What a conversation stands on (Qixi Q0091): its instructions, sent the same with every request, and what changes
 * between messages (the unit on the bench, the other windows, the "Agent changes" setting), which goes with the
 * person's next message, each part only when that part changed. In the instructions, a change made a service read the whole conversation
 * again at full price, and Claude 5.6 models refuse the request: their earlier thinking belongs to the
 * instructions it was made with (platform.claude.com, "Prefix checks on thinking blocks").
 */
import type { ContextPart, TurnContext } from "./types.ts";

type Told = { context: Map<string, string>; addons: Map<string, string> };
const mapOf = (parts: readonly ContextPart[]) => new Map(parts.map((p) => [p.about, p.text]));
const whole = (about: string, text: string | undefined): ContextPart[] => (text ? [{ about, text }] : []);

export class Standing {
  /** The instructions of this conversation, as they were at its first message. */
  system = "";
  private told: Told | undefined;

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

  /** What goes before the person's words in this message: the parts that changed, and `news`; "" when nothing did. */
  before(ctx: TurnContext, news = ""): string {
    const context = ctx.context ?? "", was = this.told;
    const now: Told = { context: mapOf(ctx.parts?.context ?? whole("what is open", context)), addons: mapOf(ctx.parts?.addons ?? whole("the add-ons", ctx.addons)) };
    // The add-ons' instructions are in the system prompt the first time.
    if (!was) this.system = context && ctx.system.endsWith(`\n\n${context}`) ? ctx.system.slice(0, -context.length - 2) : ctx.system;
    this.told = now;
    const said: string[] = [];
    if (was) {
      for (const [about, text] of now.addons) if (was.addons.get(about) !== text) said.push(`Instructions for ${about}${was.addons.has(about) ? ", instead of the earlier ones" : ", on now"}:\n${text}`);
      for (const about of was.addons.keys()) if (!now.addons.has(about)) said.push(`Off now: ${about}. Its instructions no longer apply.`);
    }
    for (const [about, text] of now.context) if (was?.context.get(about) !== text) said.push(`About ${about}:\n${text}`);
    for (const about of was?.context.keys() ?? []) if (!now.context.has(about)) said.push(`About ${about}: what was said earlier no longer applies.`);
    if (news) said.push(news);
    return said.length ? `[From Qixi, not written by the person: how things stand now; it replaces what was said before about the same]\n${said.join("\n\n")}\n[End of Qixi's note]` : "";
  }
}
