/** Who works on this cell for a task of the shared list (Qixi Q0125), in both apps' top bars: a notice, never a lock. Nothing while nobody does. */
import { type TasksEvents, type TasksMethods, type TasksNotice, taskWhose } from "@zhinu/core";
import { type CSSProperties, useEffect, useState } from "react";

export interface TaskHereClient {
  call(method: "tasks.here", params: TasksMethods["tasks.here"]["params"]): Promise<TasksNotice[]>;
  on(event: "tasks", fn: (p: TasksEvents["tasks"]) => void): () => void;
}

export function TaskHere({ client, cell }: { client: TaskHereClient | undefined; cell: string | undefined }) {
  const [list, setList] = useState<TasksNotice[]>([]);
  useEffect(() => {
    setList((was) => (was.length ? [] : was));
    if (!client || !cell) return;
    let on = true;
    const look = () => void client.call("tasks.here", { id: cell }).then((l) => on && setList((was) => (l.length || was.length ? l : was)), () => undefined);
    look();
    const off = client.on("tasks", (e) => e.cells.includes(cell) && look());
    return () => { on = false; off(); };
  }, [client, cell]);
  const others = list.filter((x) => (x.who.agent || !x.who.you) && !x.quiet), one = others[0];
  if (!one) return null;
  const say = (x: TasksNotice) => `${x.who.you ? `Y${taskWhose(x.who).slice(1)}` : taskWhose(x.who)} is working on ${x.part ?? "this cell"}`;
  return (
    <span className="task-here" role="status" title={`${others.map(say).join("\n")}\nA notice, not a lock: see Tasks in the Chat window`}>
      <i className="person-dot" aria-hidden style={{ "--person": `var(--person-${one.who.colour})` } as CSSProperties} />
      <span className="task-here-word">{say(one)}{others.length > 1 ? ` (+${others.length - 1})` : ""}</span>
    </span>
  );
}
