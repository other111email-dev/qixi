/**
 * A knowledge-base writer as a Zhinü actor (D0016): what Niulang stamps on a library cell's provenance (`createdBy`,
 * `modifiedBy`) and on a route's cable edit. Zhinü's AgentActor needs a provider; an agent writer with none (an older
 * caller, a test) is recorded as provider "not reported", never left out (batch 36 fixP: a library cell saved by an
 * agent had no provider, and its whole library could no longer be read).
 */
import type { Actor } from "@zhinu/core";
import type { Writer } from "@zhinu/kb";

export const actorOf = (w: Writer): Actor =>
  w.kind === "human" ? { kind: "human", id: w.id } : { kind: "agent", id: w.id, model: w.model ?? w.id, provider: w.provider?.trim() || "not reported", ...(w.onBehalfOf ? { onBehalfOf: w.onBehalfOf } : {}) };
