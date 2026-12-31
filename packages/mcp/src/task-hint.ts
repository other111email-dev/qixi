/** The line about the shared task list at the end of another tool's answer (Q0125): asked for only once the session says there is something. */
import { tasksLine } from "@zhinu/agent";
import type { SessionClient } from "@zhinu/core";

export function taskHint() {
  let news = false;
  return {
    /** A new connection: something may have come while there was none. */
    watch(c: SessionClient): void {
      news = true;
      c.on("tasks", (e) => {
        if (e.you) news = true;
      });
    },
    async line(c: () => Promise<SessionClient>): Promise<{ type: "text"; text: string }[]> {
      if (!news) return [];
      news = false;
      try {
        const text = tasksLine(await (await c()).call("tasks.hint", {}));
        return text ? [{ type: "text", text }] : [];
      } catch {
        return []; // the tool's own answer goes out all the same
      }
    },
  };
}
