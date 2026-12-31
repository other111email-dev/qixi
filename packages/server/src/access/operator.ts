/** Who runs a Qixi server, from its settings, for the page /privacy (Qixi Q0410). No imports: server-mode.ts reads it before anything else. */

/** Who runs a server, in their own words. */
export interface Operator {
  name: string;
  /** An e-mail address, or an https address to write at. */
  contact: string;
  /** More that only they know: where the server stands, how long its logs and other copies are kept. */
  note?: string;
}

const line = (v: string | undefined) => (v ?? "").trim();
export const MAIL = /^[^\s@<>"'():/]+@[^\s@<>"'():/]+\.[^\s@<>"'():/]+$/;
const web = (v: string) => URL.canParse(v) && new URL(v).protocol === "https:" && !new URL(v).username;

/** The settings; `wrong` says what is, as server-mode.ts does. */
export function operatorOf(env: Record<string, string | undefined>): { operator?: Operator; wrong: string[] } {
  const name = line(env["QIXI_OPERATOR"]), contact = line(env["QIXI_OPERATOR_CONTACT"]), note = line(env["QIXI_OPERATOR_NOTE"]), wrong: string[] = [];
  if (!name && !contact && !note) return { wrong };
  if (!name) wrong.push("QIXI_OPERATOR is missing: the name of the person or organisation that runs this server, for its page /privacy");
  if (!contact) wrong.push("QIXI_OPERATOR_CONTACT is missing: an e-mail address or https:// address, for the page /privacy");
  else if (!MAIL.test(contact) && !web(contact)) wrong.push(`QIXI_OPERATOR_CONTACT is an e-mail address or an https:// address, not "${contact}"`);
  if (name.length > 120) wrong.push("QIXI_OPERATOR is at most 120 characters");
  if (note.length > 2000) wrong.push("QIXI_OPERATOR_NOTE is at most 2000 characters");
  return wrong.length ? { wrong } : { wrong, operator: { name, contact, ...(note ? { note } : {}) } };
}
