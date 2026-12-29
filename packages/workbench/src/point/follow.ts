/** Listens for an agent that points at a control (Qixi Q0127), in either app. What finds it loads the first time one does. */
import type { PointAnswer, SessionClient } from "@zhinu/core";

export function followPointing(client: Pick<SessionClient, "on" | "call">, app: PointAnswer["app"]): () => void {
  return client.on("point", ({ ask, ...req }) => {
    // Without an answer the agent hears that the page didn't say.
    void import("./page.ts").then((m) => m.point(req, app)).then((answer) => client.call("view.pointed", { ask, answer })).catch((e: Error) => console.error(`Pointing: ${e.message}`));
  });
}
