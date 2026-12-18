/**
 * Test helper (batch 32 review, D0509): the wire_breaks fixture with its broken wires joined back into single wires
 * through the break point, the form an agent or an older export wrote (one wire through a junction or a bus entry's
 * wire end). Works on the fixture's printed text: the piece ending at the break takes the other piece's far end, and
 * the other piece is removed.
 */
export function unbreak(text: string, a: [number, number], at: [number, number], b: [number, number]): string {
  const xy = (p: [number, number]) => `\\(xy ${String(p[0]).replace(".", "\\.")} ${String(p[1]).replace(".", "\\.")}\\)`;
  const near = new RegExp(`${xy(a)}(\\s*)${xy(at)}`);
  const far = new RegExp(`\\s*\\(wire\\s*\\(pts\\s*${xy(at)}\\s*${xy(b)}\\s*\\)[\\s\\S]*?\\(uuid "[^"]+"\\)\\s*\\)`);
  if (!near.test(text) || !far.test(text)) throw new Error(`no broken wire ${a} → ${at} → ${b}`);
  return text.replace(near, `(xy ${a[0]} ${a[1]})$1(xy ${b[0]} ${b[1]})`).replace(far, "");
}

/** Both of the fixture's broken wires joined: R1–R3 through the bus entry's wire end, R6–R7 through the junction. */
export const unbrokenWireBreaks = (text: string) => unbreak(unbreak(text, [73.81, 40], [100, 40], [126.19, 40]), [73.81, 80], [100, 80], [126.19, 80]);
