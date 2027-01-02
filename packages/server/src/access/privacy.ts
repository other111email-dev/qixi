/**
 * /privacy (Qixi Q0410, short since Q0590): what a Qixi server keeps, who gets what, and how it ends, open to anybody. Google Play and Apple ask
 * for such a page. The program is the same everywhere, but who answers for a server is only known from its settings
 * (`QIXI_OPERATOR`, `QIXI_OPERATOR_CONTACT`): without them the page says so, and isn't called a privacy policy.
 *
 * Ben read and approved these words (2027-01-01, docs/decisions/0590): they don't change without a new yes. Each sentence is a claim about the
 * code: whoever changes what is kept, sent or deleted brings a new sentence to Ben, and raises CHANGED.
 * Nothing of this server is in it but its public name and what its owner wrote for it.
 */
import { LEAVE_DAYS, TRASH_DAYS } from "@zhinu/core";
import { type Operator, runByHtml } from "./operator.ts";
import { escape, HEAD, PAGE_CSS } from "./page.ts";
import { inShort, list, TEXT_CSS, why } from "./terms.ts";

export const PRIVACY_PATH = "/privacy";
const CHANGED = "1 January 2027";

export function privacyPage(o: { nonce: string; operator?: Operator | undefined; host?: string | undefined; /** Several knowledge bases: people delete their account themselves (Q0400), and a private one's trash is erased by time (Q0590). */ deletes?: boolean }): string {
  const { operator: by } = o, where = o.host ? ` at ${escape(o.host)}` : "", title = by ? "Privacy policy" : "What Qixi keeps, and who gets it";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${HEAD}<title>${title} · Qixi</title><style nonce="${o.nonce}">${PAGE_CSS}${TEXT_CSS}</style></head><body><main>
<h1>${title}</h1>
${by ? `<p>For the Qixi server${where} and the Qixi apps when they show it. Run by ${runByHtml(by, "Questions, or to see, correct or remove your data")}</p>${by.note ? `<p>${escape(by.note)}</p>` : ""}`
    : `<p><b>Nobody has filled in who runs this Qixi${where}.</b> So this isn't a privacy policy yet, only what the program does as it comes. For anything else ask whoever invited you.</p>
<p class="muted">For whoever runs it: QIXI_OPERATOR and QIXI_OPERATOR_CONTACT in the server's settings.</p>`}
${inShort("we keep what you make and who you are here, so that Qixi works. We sell nothing, show no ads and don't track you.")}

<h2>What we keep</h2>
${list(
    "<b>Your account:</b> your name and, if you sign in with Google or GitHub, that account's number, with its e-mail address (Google) or its user name and picture (GitHub). Never a password.",
    "<b>What you make and write:</b> designs, files, chats, messages, settings, reports you send, and who changed what and when.",
    "<b>Sign-ins:</b> which browser or app, and when it was last used.",
    "<b>AI keys and notification addresses,</b> if you add them. Keys aren't encrypted on the server.",
    "What you agreed to, whom you blocked, how much you use the server's AIs, and a log of errors.",
  )}
${why("Your designs have to be somewhere for you to open them on another computer. The history of who changed what lets people work together and take a mistake back. Sign-ins are listed so that you can end one you don't know.")}

<h2>Who gets it</h2>
${list(
    "People you share a knowledge base or room with.",
    "The AI service you choose, when you ask it something. Qixi asks you first, and you can take it back in Your account.",
    "Discord, in rooms that are linked with it.",
    "Google or GitHub if you sign in with them, a speech service if you speak to Qixi, part shops when you look up parts, and AIs that other people in your rooms have connected.",
    "The company whose computer this server runs on, and your browser's maker if you turn on notifications there.",
    "Whoever runs the server can read what is on it.",
  )}
<p>Each of these handles it under its own privacy rules. We show no ads, do no tracking and sell nothing.</p>
${why("An AI can only answer what it is sent. Whoever runs a server has to be able to repair it, so they can reach what is on it. We would rather say so than let you find out.")}

<h2>How it is protected</h2>
<p>Connections are encrypted. Only people you let in, and whoever runs the server, can open what is private.</p>

<h2>How long, and deleting</h2>
${list(
    ...(o.deletes
      ? [
          `What you delete in a private knowledge base is erased after ${TRASH_DAYS} days, unless something there still uses it. A whole knowledge base that you delete is kept until you delete your account.`,
          "What you shared may stay, because other people's designs can depend on it.",
        ]
      : ["Files, designs and chats that you delete go to a trash, and stay there until whoever runs the server removes it."]),
    "Backups keep a copy until newer ones replace them, or whoever runs the server deletes them.",
    o.deletes
      ? `Delete your account in Qixi under Your account, or at <a href="/delete-account">${o.host ? escape(o.host) : ""}/delete-account</a>. You have ${LEAVE_DAYS} days to change your mind.`
      : `To delete your account, ask ${by ? escape(by.name) : "whoever runs this server"}.`,
  )}
${o.deletes ? why(`${TRASH_DAYS} days, so that a click by mistake isn't the end. Shared things stay, because somebody else's design may be built on yours.`) : ""}

<h2>On the phone</h2>
<p>Camera, microphone and notifications are used only when you start them, and the phone asks you first where it can. Qixi never asks for your location or contacts.</p>

<p class="muted">Last changed on ${CHANGED}. <a href="/terms">Rules</a></p>
<p><a href="/">Back to Qixi</a></p>
</main></body></html>`;
}
