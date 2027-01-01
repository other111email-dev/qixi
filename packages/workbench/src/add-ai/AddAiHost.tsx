/**
 * Where "Add an AI" (Qixi Q0320) is drawn: once in each app, over whatever is open. Its code loads when it first opens. It opens by
 * itself, once, for somebody new on a Qixi where people sign in (Q0540): which AI they use, then the tour.
 */
import { amongOthers, CHAT_LIST_VERSION, type SessionClient } from "@zhinu/core";
import { useCallback, useEffect, useState } from "react";
import { lazyPanel } from "../lazy-panel.tsx";
import { settingsSection } from "../settings/model.ts";
import { CHAT_PANEL, chatBar } from "../chat/chat-bar.ts";
import { askInChat } from "../chat/queue.ts";
import { phoneLayout } from "../shell/narrow.ts";
import { phoneSide } from "../shell/phone-side.ts";
import { type AddAiAsk, addAiAway, chatStarts, openWelcome, useAddAiAsked, useWelcomeWaits } from "./open.ts";

const AddAi = lazyPanel(() => import("./AddAi.tsx"), "AddAi", null);

/** What starts the tour (Q0127), as a person would type it. */
export const TOUR = "Start the Qixi tour";
type Client = Pick<SessionClient, "call" | "on" | "hello">;

/** Somebody who was never greeted, and has no AI yet or never wrote anything here. Whoever works here already isn't asked. */
async function isNew(client: Client): Promise<boolean> {
  if (!amongOthers(client.hello.access) || (await client.call("prefs.get", {})).welcomed) return false;
  const [mine, chats] = await Promise.all([client.call("ai.mine", {}), client.call("chat.list", { chatIndex: CHAT_LIST_VERSION })]);
  if (!mine.ready && mine.choice !== "program") return true;
  return !chats.chats.length;
}

export function AddAiHost({ client, showChat, showSettings, example }: { client: Client; showChat(): void; showSettings(): void; /** Opens an example with its own steps, for a look round without an AI. */ example?: (() => void) | undefined }) {
  // Back from Google's page on a phone that has loaded Qixi anew: the steps are there again.
  const [ask, setAsk] = useState<{ at: AddAiAsk; n: number } | undefined>(() => (addAiAway.out() ? { at: { maker: "gemini", way: "key" }, n: 0 } : undefined));
  useAddAiAsked(useCallback((at) => setAsk((a) => ({ at, n: (a?.n ?? 0) + 1 })), []));
  useEffect(() => {
    let live = true;
    // Not known (the connection went, an older server): nobody is greeted, and asked again at the next visit.
    // Back from Google's page, the window is there already: it goes on as the welcome it was.
    const back = addAiAway.out();
    void isNew(client).then((yes) => live && yes && (back ? setAsk((a) => a && { ...a, at: { ...a.at, welcome: true } }) : openWelcome()), () => undefined);
    return () => void (live = false);
  }, [client]);
  const waits = useWelcomeWaits();
  if (!ask || (waits && ask.at.welcome)) return null;
  const close = () => {
    addAiAway.done();
    setAsk(undefined);
    if (ask.at.welcome) void client.call("prefs.set", { prefs: { welcomed: true } }).catch(() => undefined);
  };
  const chat = () => {
    close();
    chatStarts();
    if (phoneLayout()) phoneSide.see(CHAT_PANEL);
    else showChat();
  };
  return (
    <AddAi
      key={ask.n}
      client={client}
      at={ask.at}
      close={close}
      chat={chat}
      tour={() => {
        chatBar.get().rooms?.open(undefined); // in one's own chat, not in a room
        chat();
        askInChat(TOUR);
      }}
      example={example && (() => (close(), example()))}
      models={(section = "chat") => (close(), settingsSection.ask(section), showSettings())}
    />
  );
}
