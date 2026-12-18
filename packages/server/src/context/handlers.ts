/** The session's unit.* methods (D0070), registered in session.ts. */
import type { Actor, Methods } from "@zhinu/core";
import type { UnitContextHost } from "./index.ts";

type UnitMethod = Extract<keyof Methods, `unit.${string}`>;
type Handlers = { [M in UnitMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

const humanOnly = (a: Actor, what: string) => {
  if (a.kind !== "human") throw new Error(`Only a person can ${what}`);
  return a.id;
};

/** `personOf`: the person a client is, or acts for (agents read their person's unit). `hostOf`: the session's host, once made. */
export function unitHandlers(hostOf: () => UnitContextHost, personOf: (a: Actor) => string): Handlers {
  return {
    "unit.scan": ({ raw, symbology, via }, c) => hostOf().scan(personOf(c.actor), raw, { ...(symbology ? { symbology } : {}), ...(via ? { via } : {}) }),
    "unit.get": (_p, c) => hostOf().get(personOf(c.actor)) ?? null,
    // An agent may correct what its person said is wrong; the correction says it was the agent (D0016).
    "unit.correct": ({ patch }, c) => hostOf().correct(personOf(c.actor), patch, c.actor),
    "unit.clear": (_p, c) => {
      hostOf().clear(personOf(c.actor));
      return null;
    },
    "unit.config.get": () => hostOf().config(),
    "unit.config.set": ({ config }, c) => {
      humanOnly(c.actor, "change where unit context comes from");
      return hostOf().configure(config);
    },
    "unit.profile.set": ({ profile }, c) => hostOf().setProfile(humanOnly(c.actor, "change their profile"), profile),
  };
}
