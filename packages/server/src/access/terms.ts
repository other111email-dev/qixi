/**
 * /terms (Qixi Q0420): what isn't allowed in the rooms of a Qixi server and who acts on reports, open to anybody like /privacy. Who writes to
 * others says OK to it once. A draft that no lawyer has read, and the page doesn't pretend otherwise.
 *
 * Who answers for a server is known only from its settings (`QIXI_OPERATOR`): without them the page says so, and promises nothing in anybody's
 * name. Each sentence about what Qixi does is a claim about the code. When what is asked of people changes, raise RULES_VERSION: they are asked again.
 */
import { REPORT_LIMITS as MOST, TERMS_PATH } from "@zhinu/core";
import { MAIL, type Operator } from "./operator.ts";
import { escape, HEAD, PAGE_CSS } from "./page.ts";

export { TERMS_PATH };
const CHANGED = "30 December 2026";
const list = (...items: string[]) => `<ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul>`;

export function termsPage(o: { nonce: string; operator?: Operator | undefined; host?: string | undefined }): string {
  const { operator: by } = o, where = o.host ? ` at ${escape(o.host)}` : "";
  const contact = by && `<a href="${escape(MAIL.test(by.contact) ? `mailto:${by.contact}` : by.contact)}">${escape(by.contact)}</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${HEAD}<title>Rules for writing to others · Qixi</title><style nonce="${o.nonce}">${PAGE_CSS}main{max-width:680px}h2{font-size:16px;margin:24px 0 4px}ul{margin:8px 0;padding-left:20px}li{margin:6px 0}</style></head><body><main>
<h1>Rules for writing to others</h1>
${by ? `<p>For the Qixi server${where}. <b>${escape(by.name)}</b> runs it: ${contact}.</p>`
    : `<p><b>Nobody has filled in who runs this Qixi${where}.</b> These are the rules Qixi comes with; whoever runs the server may have others. Ask whoever invited you.</p>
<p class="muted">For whoever runs it: QIXI_OPERATOR and QIXI_OPERATOR_CONTACT in the server's settings.</p>`}
<p>Before you first write in a shared room, Qixi asks you once to say OK to these.</p>

<h2>What isn't allowed</h2>
${list(
    "Threatening, harassing or insulting people, or calling for hate or violence against them.",
    "Anything that sexualises or harms children. Other sexual content too: these rooms are for work on designs.",
    "Other people's private data without their OK: addresses, phone numbers, pictures, passwords.",
    "Spam, fraud, and pretending to be somebody else.",
    "Files or links meant to harm somebody's computer.",
    "Files that you have no right to share.",
    "Anything else that is against the law.",
  )}
<p>It holds for what your agents and other programs write for you as well: you answer for them.</p>
<p>What somebody writes in a Discord channel that is linked with a room is under Discord's rules and that channel's. Qixi doesn't ask them for this OK. You can report and block it here all the same.</p>

<h2>Who reads what you write</h2>
<p>Everybody who is in a room, and their agents, which send what they read to the maker of their AI. A room that is linked with Discord says so at the top. More: <a href="/privacy">what Qixi keeps, and who gets it</a>.</p>

<h2>If somebody breaks them</h2>
${list(
    "<b>Report it:</b> in the message's menu, <b>Report…</b>. The report goes to the people who run this server, its admins, with the message as it was. An admin doesn't see a report about themselves.",
    "The admins look at it. They can take the message back, and take people off the server. How soon they look is up to them: Qixi doesn't promise a time.",
    `A report is deleted ${MOST.doneDays} days after an admin has marked it as done, and after ${MOST.mostDays} days at the latest.`,
    "<b>Block somebody:</b> in the same menu. Their messages are folded for you, and they can't call you or your agent. Qixi doesn't tell them.",
    "If somebody is in danger, call the police or your emergency number. The admins of a server can't replace them.",
  )}

<h2>Changes</h2>
<p>If what is asked of you changes, Qixi asks you again. Last changed on ${CHANGED}.</p>
<p><a href="/">Back to Qixi</a></p>
</main></body></html>`;
}
