/**
 * Programs of a person's own that work in this Qixi with them (Q0081): a coding agent on their computer, or
 * another that speaks MCP. Each has a key its person makes and ends; what it may do is what they may, at most an
 * editor's (access/gate.ts). People only: an agent makes nobody a way in.
 */
import type { AiProgram, AiProgramMethods, Actor } from "@zhinu/core";
import type { Access, Gate, Standing } from "../access/gate.ts";

type Caller = { actor: Actor; access?: Access };
type Handlers = { [M in keyof AiProgramMethods]: (p: AiProgramMethods[M]["params"], c: Caller) => AiProgramMethods[M]["result"] };

export function programHandlers(host: { gate(): Gate | undefined; standing(c: Caller): Standing | undefined; /** Of the knowledge base a program connects to, when this isn't its process (Q0144). */ prefix?: string }): Handlers {
  const who = (c: Caller): { gate: Gate; person: string } => {
    if (c.actor.kind !== "human") throw new Error("A key for a program is for a person to make, in the chat's AI list");
    const gate = host.gate(), person = c.access?.via === "device" ? host.standing(c)?.person : undefined;
    if (!gate?.signIn || !person || c.access?.device?.startsWith("app-")) throw new Error("Programs on this computer connect to this Qixi without a key: Settings, About says how");
    return { gate, person };
  };
  const list = (gate: Gate, person: string) => {
    const at = gate.addresses()[0], url = at && at + (host.prefix ?? "");
    const programs = gate.store.programs(person).map(({ heard, ...p }): AiProgram => ({ ...p, ...(heard ? { lastSeen: heard } : {}) }));
    return { programs, ...(url ? { url: `${url}/mcp` } : {}) };
  };
  return {
    "ai.programs": (_p, c) => {
      const { gate, person } = who(c);
      return list(gate, person);
    },
    "ai.program.add": ({ name }, c) => {
      const { gate, person } = who(c);
      const { id, key, at } = gate.store.addProgram(person, typeof name === "string" && name.trim() ? name : "Claude Code", c.access?.device);
      const l = list(gate, person);
      return { program: l.programs.find((p) => p.id === id) ?? { id, name: String(name), at }, key, ...(l.url ? { url: l.url } : {}) };
    },
    "ai.program.code": (_p, c) => {
      const { gate, person } = who(c), { url } = list(gate, person);
      return { ...gate.store.setupCode(person, c.access!.device!), ...(url ? { url } : {}) };
    },
    "ai.program.end": ({ id }, c) => {
      const { gate, person } = who(c);
      if (!list(gate, person).programs.some((p) => p.id === id)) throw new Error("That program is ended already");
      gate.store.removeDevice(String(id));
      return list(gate, person);
    },
  };
}
