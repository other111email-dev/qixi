/**
 * Zhinü's companion (D0131, D0147): the shared companion (@qixi/workbench/companion, D0235) with Zhinü's
 * character, her settings from the person's prefs, the open design's edits and the agents' presence. With Niulang's
 * add-on on and a window of his in front somewhere, the boy (and his ox) is here too, by his windows, and the two meet
 * at a handoff (Qixi Q0090; handoffs.ts says which events are one).
 */
import { type CompanionSettings as CoreSettings } from "@zhinu/core";
import { CALL_EVENT, Companion as Shared, type CompanionSettings, followArmRuns, followHandoffs, newPair, NIULANG_CHARACTER, signalHandoff, ZHINU_CHARACTER } from "@qixi/workbench/companion";
import { windowPalette } from "@qixi/workbench";
import type { DockviewApi } from "dockview-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { chatStore } from "../chat-host.ts";
import { useZhinu } from "../context.tsx";

export { CALL_EVENT };

/** The package's settings type and Zhinü's core one must stay the same shape (D0235): this fails to type-check otherwise. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _same: Same<CompanionSettings, CoreSettings> = true;
void _same;

/** Whether a window of Niulang's kind is in front in some part of the dock (a tab behind another isn't there to stand by). */
/** Lower than this (px, its title bar with it) a window of his has no spot where he covers neither the picture nor its buttons: he goes (Q0099); he comes when it has a little more, so a line of words at the top of the page doesn't send him off and back. */
const HIS_ROOM = 480, HE_COMES = 520;
/** `there`: one of Niulang's windows shows; `room`: one of them is high enough for him. */
function useNiulangWindow(api: RefObject<DockviewApi | null>, dockReady: boolean): { there: boolean; room: boolean } {
  const [there, setThere] = useState(false), [room, setRoom] = useState(false);
  useEffect(() => {
    const d = api.current;
    if (!d) return;
    const look = () => {
      const his = d.groups.filter((g) => !!g.activePanel && windowPalette(g.activePanel.view.contentComponent) === "niulang");
      setThere(his.length > 0);
      setRoom((was) => his.some((g) => g.api.height >= (was ? HIS_ROOM : HE_COMES)));
    };
    look();
    const subs = [d.onDidLayoutChange(look), d.onDidActivePanelChange(look)];
    return () => subs.forEach((s) => s.dispose());
  }, [api, dockReady]);
  return { there, room };
}

/** Listens for handoffs: the chat agent's tools as they finish, and a live run whose servos turn an assembly. Answers whether the agent is busy on Niulang's side. */
function useHandoffs(on: boolean): boolean {
  const { client } = useZhinu().src;
  const [his, setHis] = useState(false);
  useEffect(() => {
    if (!on) return setHis(false);
    const follow = followHandoffs();
    // What is in the chat already is old news, a chat opened later too: only a call seen waiting for its answer counts.
    const waiting = new Set<string>();
    let users = -1;
    const see = () => {
      const now = chatStore.items.filter((i) => i.kind === "user" && !i.follows).length;
      if (now !== users) (users = now), follow.asked();
      for (const i of chatStore.items) {
        if (i.kind !== "tool") continue;
        if (!i.result) {
          if (chatStore.running) waiting.add(i.id);
        } else if (waiting.delete(i.id) && !i.result.isError) {
          const walks = follow.worked(i.name, i.args);
          if (walks) signalHandoff(walks);
        }
      }
      setHis(chatStore.running && follow.side() === "niulang");
    };
    see();
    return chatStore.subscribe(see);
  }, [on]);
  useEffect(() => {
    if (!on || !client) return;
    const starts = followArmRuns();
    return client.on("live", (s) => {
      if (!starts(s)) return;
      const walks = followHandoffs().worked("live-run-with-arm");
      if (walks) signalHandoff(walks);
    });
  }, [on, client]);
  return his;
}

export function Companion({ api, dockReady }: { api: RefObject<DockviewApi | null>; dockReady: boolean }) {
  const z = useZhinu();
  const { there, room } = useNiulangWindow(api, dockReady), both = there && z.has("niulang"), he = both && room;
  const his = useHandoffs(he);
  const pair = useRef<ReturnType<typeof newPair>>(undefined);
  const shared = { api, pair: (pair.current ??= newPair(Date.now())), settings: z.prefs.companion, onSettings: (companion: CompanionSettings) => z.setPrefs({ companion }) };
  return (
    <>
      <Shared
        {...shared}
        character={ZHINU_CHARACTER}
        {...(both ? { side: "zhinu" as const } : {})}
        agentWorking={z.src.presence.some((p) => p.actor.kind === "agent" && !!p.status)}
        docId={z.project ? z.src.designId : undefined}
        doc={z.project}
      />
      {he && <Shared {...shared} character={NIULANG_CHARACTER} side="niulang" quiet agentWorking={his} working={his} dark={z.dark} homeSelector="canvas" />}
    </>
  );
}
