/**
 * The answer check (e12, D0494): when the agent's finished answer says where to put probes but the turn made no
 * step card, it gets one short note and one retry; if it still doesn't, the chat shows a quiet Make steps button.
 *
 * Plain code, no model judging (hard rule 1): a pattern over the finished text, pin references plus probe words.
 * It runs once the turn has ended, so the answer streams as before and a turn done right costs well under a
 * millisecond. What it found is logged (`AnswerCheck.log`) so the pattern can be tuned.
 */

/** Tools whose result is a step card in the chat (D0493). Claude Code's names come without the mcp__zhinu__ prefix. */
export const STEP_CARD_TOOLS = new Set(["make_steps", "show_probe", "create_walkthrough", "play_walkthrough"]);

/** The note sent for the one retry. */
export const RETRY_NOTE =
  "You described where to probe without step cards. Call make_steps with those steps now (one probe pair per step, red and black on real pins), and don't repeat the probe places in the text: the card shows them.";

/** The button under an answer that still has none (ChatEvent "info" with `actions`). */
export const MAKE_STEPS_ACTION = { label: "Make steps", ask: "Make those probe places into step cards with make_steps." };

/** A pin as people and the agent write it: R1.1, U3.7, J1 pin 2, LED1.K, pin 3 of U2. */
const PIN = String.raw`(?:\b[A-Z]{1,4}\d{1,4}[.:](?:\d{1,3}|[A-Za-z]{1,4})\b|\b[A-Z]{1,4}\d{1,4}\s+pin\s+\w{1,4}\b|\bpin\s+\w{1,4}\s+(?:of|on)\s+[A-Z]{1,4}\d{1,4}\b)`;
/** A test point or a net a probe can sit on (TP3, GND, 3V3, +5V, VCC). */
const SPOT = String.raw`(?:${PIN}|\bTP\d+\b|\bGND\b|\b(?:\+?\d+V\d*|\d+V\d+)\b|\bV(?:CC|DD|IN|BUS)\b)`;

const PROBE_PLACE = [
  // "red on R1.1", "black probe to GND", "red lead at J1 pin 1"
  new RegExp(String.raw`\b(?:red|black|positive|negative|ground|common|COM)\s*(?:probe|lead|clip)?\s*(?:\([^)]{0,20}\)\s*)?(?:on|at|to|goes\s+(?:on|to)|onto)\s+(?:the\s+)?${SPOT}`, "i"),
  // "probe R1.1", "measure across R1.1 and R1.2", "measure between J1.1 and GND"
  new RegExp(String.raw`\b(?:probe|measure|put\s+the\s+(?:meter|probes?))\b[^.\n]{0,40}?${PIN}`, "i"),
];
/** A meter setting or a reading near the places makes a pin list a probe instruction. */
const METER = /\b(?:DC\s*V(?:olts)?|AC\s*V(?:olts)?|volts?|ohms?|Ω|continuity|diode\s+(?:mode|test)|multimeter|meter|DMM|scope)\b/i;
const PIN_RE = new RegExp(PIN, "g");

export interface AnswerFinding {
  /** Should the agent be asked again? */
  fire: boolean;
  /** Why, in words (logged). */
  reason: string;
  /** The probe places it saw, for the log. */
  places: string[];
}

/**
 * Does this finished answer name probe places without a step card? `tools`: the tools the turn called (names, with
 * or without the mcp__zhinu__ prefix) that came back without an error.
 */
export function checkAnswer(answer: string, tools: Iterable<string>): AnswerFinding {
  // One space for many: the patterns below allow spaces in several places, and would try every way to share a long run of them.
  const text = answer.replace(/\s+/g, (s) => (s.includes("\n") ? "\n" : " "));
  const used = [...tools].map((t) => t.replace(/^mcp__zhinu__/, ""));
  const card = used.find((t) => STEP_CARD_TOOLS.has(t));
  const places = [...new Set(PROBE_PLACE.flatMap((re) => [...text.matchAll(new RegExp(re.source, "gi"))].map((m) => m[0].trim())))];
  const pins = [...new Set(text.match(PIN_RE) ?? [])];
  // Two pins with a meter setting is a probe instruction even without "red" / "black" ("measure DC volts from J1.1 to J1.2").
  const meterPins = pins.length >= 2 && METER.test(text) && /\b(?:measure|probe|reading|read|check)\b/i.test(text);
  const named = places.length > 0 || meterPins;
  if (!named) return { fire: false, reason: "no probe places in the answer", places: [] };
  if (card) return { fire: false, reason: `probe places with a step card (${card})`, places: places.length ? places : pins };
  return { fire: true, reason: places.length ? "probe places named without a step card" : "pins with a meter setting and no step card", places: places.length ? places : pins };
}
