/**
 * Roles (D0069): what a person, or an agent acting for them, may do.
 *
 * Every command has a capability class; a role allows some classes. The
 * engine checks this where commands enter (D0004), so the UI, the chat agent,
 * MCP agents and the CLI are all held to the same rule.
 *
 * To declare the class of a new command, add one line to its CommandDef:
 *   capability: "annotate",
 * (or one line in COMMAND_CAPABILITIES below). Undeclared = "edit_design".
 *
 * This is a workflow guard, not security: the role comes from the local
 * config, and nothing authenticates who is at the keyboard.
 */
import { z } from "zod";

export const Capability = z.enum([
  /** Look at things without changing anything (reserved; reads don't go through commands). */
  "view",
  /** Overlays, probe markers, comments, walkthroughs, knowledge notes: not the design. */
  "annotate",
  /** Measurements, findings and other readings taken on real hardware. */
  "record",
  /** Change the schematic itself (and undo/redo of such changes). */
  "edit_design",
  /** Verify, acknowledge or dispute provenance; decide agents' proposals. */
  "review_verify",
  /** Settings that affect everybody (reserved). */
  "admin",
]);
export type Capability = z.infer<typeof Capability>;

export const Role = z.enum(["engineer", "technician"]);
export type Role = z.infer<typeof Role>;

/** Who gets a role when nothing says otherwise: single-user use is unchanged. */
export const DEFAULT_ROLE: Role = "engineer";

export const ROLE_CAPABILITIES: Record<Role, readonly Capability[]> = {
  engineer: Capability.options,
  technician: ["view", "annotate", "record"],
};

/** Ordered from fewest rights to most: a client may ask for a lower role, never a higher one. */
const RANK: Record<Role, number> = { technician: 0, engineer: 1 };

/** Capability classes of the core's commands (commands may also declare `capability` themselves). */
export const COMMAND_CAPABILITIES: Record<string, Capability> = {
  "comment.add": "annotate",
  "comment.resolve": "annotate",
  "overlay.add": "annotate",
  "overlay.update": "annotate",
  "overlay.remove": "annotate",
  "ink.stroke.edit": "annotate",
  "overlay.clear": "annotate",
  "walkthrough.create": "annotate",
  "walkthrough.remove": "annotate",
  "chain.write": "annotate",
  "chain.walkthrough": "annotate",
  "chain.remove": "annotate",
  "fmea.sync": "annotate",
  "fmea.write": "annotate",
  "answer.template.write": "annotate",
  "answer.override": "annotate",
  "knowledge.add": "annotate",
  "knowledge.node.add": "annotate",
  "knowledge.faultNote": "annotate",
  "knowledge.node.status": "review_verify",
  "knowledge.remove": "annotate",
  "knowledge.group.create": "annotate",
  "knowledge.group.remove": "annotate",
  "knowledge.group.setParent": "annotate",
  "knowledge.suggest": "annotate",
  "knowledge.reconfirm": "review_verify",
  "knowledge.retire": "review_verify",
  "release.rules.set": "review_verify",
  "provenance.verify": "review_verify",
  "provenance.acknowledge": "review_verify",
  "provenance.dispute": "review_verify",
  "provenance.recordVerdict": "review_verify",
  "proposal.decide": "review_verify",
  // Probe markers (D0067) and debug trees (D0068): technicians probe, record readings and findings,
  // and the chat may save an off-tree path as a new unverified branch for them. Trees are knowledge, like knowledge.*.
  "probe.show": "annotate",
  "probe.clear": "annotate",
  "debug.reading.record": "record",
  "debug.finding.record": "record",
  "debug.branch.add": "record",
  "debug.tree.put": "annotate",
  "debug.tree.remove": "annotate",
  // Everything else (symbol.*, wire.add, label.*, objects.*, proposal.record, …) is edit_design.
};

/** The class of a command: its own declaration, else the table, else edit_design (the safe default). */
export function capabilityOf(type: string, declared?: Capability): Capability {
  return declared ?? COMMAND_CAPABILITIES[type] ?? "edit_design";
}

export function roleAllows(role: Role, cap: Capability): boolean {
  return ROLE_CAPABILITIES[role].includes(cap);
}

/** The lower of two roles. */
export function lowerRole(a: Role, b: Role): Role {
  return RANK[a] <= RANK[b] ? a : b;
}

const WHAT: Record<Capability, string> = {
  view: "view the design",
  annotate: "add notes or markers",
  record: "record measurements",
  edit_design: "edit the schematic",
  review_verify: "verify, dispute or decide on changes",
  admin: "change shared settings",
};

const PLURAL: Record<Role, string> = { engineer: "Engineers", technician: "Technicians" };

/** A refusal the chat can explain, with what is still possible. */
export function refusalMessage(role: Role, type: string, cap: Capability): string {
  const alt = roleAllows(role, "annotate") ? " Add a comment for engineering instead (comment.add)." : "";
  return `${PLURAL[role]} can't ${WHAT[cap]} (${type} needs "${cap}", D0069).${alt}`;
}

/**
 * Local role assignment (roles.json in the config directory). People not
 * listed get `default` (engineer unless set).
 */
export const RolesConfig = z.object({
  default: Role.optional(),
  people: z.record(z.string(), Role).default({}),
});
export type RolesConfig = z.infer<typeof RolesConfig>;

export function roleFor(config: RolesConfig | undefined, person: string | undefined): Role {
  return (person !== undefined ? config?.people[person] : undefined) ?? config?.default ?? DEFAULT_ROLE;
}
