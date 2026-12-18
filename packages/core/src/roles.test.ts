import { describe, expect, it } from "vitest";
import { commands, Engine, type Host, markImported, RoleError } from "./engine.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { Capability, capabilityOf, COMMAND_CAPABILITIES, lowerRole, refusalMessage, Role, roleAllows, roleFor } from "./roles.ts";

const engineer: Actor = { kind: "human", id: "Ben", role: "engineer" };
const legacy: Actor = { kind: "human", id: "Ben" }; // no role: engineer
const tech: Actor = { kind: "human", id: "Tia", role: "technician" };
const techAgent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Tia", role: "technician" };

function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-11-14T12:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}

function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "root.kicad_sch": {
        file: "root.kicad_sch", uuid: "root", libSymbols: {}, wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
        symbols: [{
          uuid: "r1", libId: "Device:R", at: { x: 10, y: 10 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
          fields: { Reference: "R1", Value: "1k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
          annotations: [{ path: "/root", reference: "R1", unit: 1 }],
        }],
      },
    },
  };
}

const anchor = { type: "symbol" as const, id: "r1" };
/** One command per class that has core commands. */
const samples: Record<"annotate" | "edit_design" | "review_verify", { type: string; args: unknown }[]> = {
  annotate: [
    { type: "overlay.add", args: { kind: "highlight", anchor, color: "attention" } },
    { type: "comment.add", args: { text: "R1 looks scorched on unit 12", anchor } },
    { type: "knowledge.add", args: { target: { type: "symbol", id: "r1" }, kind: "role", text: "pull-up" } },
  ],
  edit_design: [
    { type: "symbol.move", args: { uuid: "r1", at: { x: 20, y: 20 } } },
    { type: "wire.add", args: { sheet: "root.kicad_sch", a: { x: 0, y: 0 }, b: { x: 5, y: 0 } } },
    { type: "symbol.setField", args: { uuid: "r1", name: "Value", value: "4k7" } },
  ],
  review_verify: [{ type: "provenance.verify", args: { target: "r1" } }],
};

function seeded(): Engine {
  // r1 needs a provenance record to verify; an earlier edit gives undo something to do.
  const e = new Engine(markImported(project(), engineer, "t0", "root.kicad_sch"), host());
  e.dispatch(engineer, { type: "symbol.move", args: { uuid: "r1", at: { x: 10, y: 10 } } });
  return e;
}

describe("roles (D0069)", () => {
  it("maps roles to capability classes: technician = view, annotate, record; engineer = all", () => {
    for (const c of Capability.options) expect(roleAllows("engineer", c)).toBe(true);
    expect(Capability.options.filter((c) => roleAllows("technician", c))).toEqual(["view", "annotate", "record"]);
  });

  it("treats an undeclared command as edit_design", () => {
    expect(capabilityOf("probe.someNewThing")).toBe("edit_design");
    expect(capabilityOf("probe.someNewThing", "annotate")).toBe("annotate");
    expect(capabilityOf("comment.add")).toBe("annotate");
  });

  it("every class in the table is a known one, and every table entry is a real command", () => {
    for (const [type, cap] of Object.entries(COMMAND_CAPABILITIES)) {
      expect(Capability.options).toContain(cap);
      expect(Object.keys(commands)).toContain(type);
    }
  });

  it("reads roles from the local config, engineer by default", () => {
    expect(roleFor(undefined, "Ben")).toBe("engineer");
    expect(roleFor({ people: { Tia: "technician" } }, "Tia")).toBe("technician");
    expect(roleFor({ people: { Tia: "technician" } }, "Ben")).toBe("engineer");
    expect(roleFor({ default: "technician", people: { Ben: "engineer" } }, "Sam")).toBe("technician");
    expect(lowerRole("engineer", "technician")).toBe("technician");
    expect(Role.options).toEqual(["engineer", "technician"]);
  });

  for (const [cls, list] of Object.entries(samples)) {
    for (const call of list) {
      const techOk = roleAllows("technician", cls as Capability);
      it(`${call.type} (${cls}): engineer allowed, technician ${techOk ? "allowed" : "refused"}`, () => {
        for (const who of [engineer, legacy]) seeded().dispatch(who, call);
        const e = seeded();
        if (techOk) {
          e.dispatch(tech, call);
          e.dispatch(techAgent, call);
        } else {
          const before = e.state;
          expect(() => e.dispatch(tech, call)).toThrow(RoleError);
          expect(() => e.dispatch(techAgent, call)).toThrow(RoleError);
          expect(e.state).toBe(before);
        }
      });
    }
  }

  it("refuses the whole transaction if one command isn't allowed", () => {
    const e = seeded();
    const n = e.log.length;
    expect(() => e.dispatch(tech, [samples.annotate[0]!, samples.edit_design[0]!])).toThrow(RoleError);
    expect(e.log).toHaveLength(n);
    expect(Object.keys(e.state.overlays)).toHaveLength(0);
  });

  it("refuses undo and redo for technicians", () => {
    const e = seeded();
    expect(() => e.undo(tech)).toThrow(RoleError);
    expect(() => e.redo(techAgent)).toThrow(RoleError);
    expect(e.undo(engineer)).toBeDefined();
  });

  it("explains the refusal so the chat can offer a comment instead", () => {
    const e = seeded();
    let err: unknown;
    try {
      e.dispatch(techAgent, samples.edit_design[0]!);
    } catch (x) {
      err = x;
    }
    expect(err).toBeInstanceOf(RoleError);
    expect((err as RoleError).role).toBe("technician");
    expect((err as RoleError).capability).toBe("edit_design");
    expect((err as Error).message).toBe(refusalMessage("technician", "symbol.move", "edit_design"));
    expect((err as Error).message).toMatch(/^Technicians can't edit the schematic .*comment/);
  });

  it("records the role in provenance and the log; a technician's note is human data", () => {
    const e = seeded();
    const { created, txn } = e.dispatch(tech, samples.annotate[1]!);
    const p = e.state.provenance[created[0]!]!;
    expect(p.createdBy).toEqual(tech);
    expect(p.origin).toBe("human");
    expect(txn.actor.role).toBe("technician");
  });
});
