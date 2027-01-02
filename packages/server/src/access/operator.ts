/** Who runs a Qixi server, from its settings, for the page /privacy (Qixi Q0410). No imports: server-mode.ts reads it before anything else. */

/** Who runs a server, in their own words. */
export interface Operator {
  name: string;
  /** An e-mail address, or an https address to write at. Without it the pages say that one is coming (Q0590). */
  contact?: string;
  /** More that only they know: where the server stands, how long its logs and other copies are kept. */
  note?: string;
}

const line = (v: string | undefined) => (v ?? "").trim();
export const MAIL = /^[^\s@<>"'():/]+@[^\s@<>"'():/]+\.[^\s@<>"'():/]+$/;
const web = (v: string) => URL.canParse(v) && new URL(v).protocol === "https:" && !new URL(v).username;

const escape = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** After "Run by": their name, and how to reach them. `about`: what the address is for. */
export function runByHtml(by: Operator, about = ""): string {
  const name = escape(by.name);
  if (!by.contact) return `<b>${name}</b>. A contact address is coming soon. Until then, write to ${name} in a room here.`;
  return `<b>${name}</b>${about ? `. ${about}` : ""}: <a href="${escape(MAIL.test(by.contact) ? `mailto:${by.contact}` : by.contact)}">${escape(by.contact)}</a>.`;
}

/** Said once when a server starts. */
export const NO_CONTACT = "QIXI_OPERATOR_CONTACT is not set: the pages /privacy and /terms say that a contact address is coming soon.";

/** The settings; `wrong` says what is, as server-mode.ts does. */
export function operatorOf(env: Record<string, string | undefined>): { operator?: Operator; wrong: string[] } {
  const name = line(env["QIXI_OPERATOR"]), contact = line(env["QIXI_OPERATOR_CONTACT"]), note = line(env["QIXI_OPERATOR_NOTE"]), wrong: string[] = [];
  if (!name && !contact && !note) return { wrong };
  if (!name) wrong.push("QIXI_OPERATOR is missing: the name of the person or organisation that runs this server, for its page /privacy");
  if (contact && !MAIL.test(contact) && !web(contact)) wrong.push(`QIXI_OPERATOR_CONTACT is an e-mail address or an https:// address, not "${contact}"`);
  if (name.length > 120) wrong.push("QIXI_OPERATOR is at most 120 characters");
  if (note.length > 2000) wrong.push("QIXI_OPERATOR_NOTE is at most 2000 characters");
  return wrong.length ? { wrong } : { wrong, operator: { name, ...(contact ? { contact } : {}), ...(note ? { note } : {}) } };
}
