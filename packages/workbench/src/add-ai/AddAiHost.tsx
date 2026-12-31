/** Where "Add an AI" (Qixi Q0320) is drawn: once in each app, over whatever is open. Its code loads when it first opens. */
import type { SessionClient } from "@zhinu/core";
import { useCallback, useState } from "react";
import { lazyPanel } from "../lazy-panel.tsx";
import { settingsSection } from "../settings/model.ts";
import { CHAT_PANEL } from "../chat/chat-bar.ts";
import { phoneLayout } from "../shell/narrow.ts";
import { phoneSide } from "../shell/phone-side.ts";
import { type AddAiAsk, addAiAway, chatStarts, useAddAiAsked } from "./open.ts";

const AddAi = lazyPanel(() => import("./AddAi.tsx"), "AddAi", null);

export function AddAiHost({ client, showChat, showSettings }: { client: Pick<SessionClient, "call" | "on" | "hello">; showChat(): void; showSettings(): void }) {
  // Back from Google's page on a phone that has loaded Qixi anew: the steps are there again.
  const [ask, setAsk] = useState<{ at: AddAiAsk; n: number } | undefined>(() => (addAiAway.out() ? { at: { maker: "gemini", way: "key" }, n: 0 } : undefined));
  useAddAiAsked(useCallback((at) => setAsk((a) => ({ at, n: (a?.n ?? 0) + 1 })), []));
  if (!ask) return null;
  const close = () => (addAiAway.done(), setAsk(undefined));
  return (
    <AddAi
      key={ask.n}
      client={client}
      at={ask.at}
      close={close}
      chat={() => {
        close();
        chatStarts();
        if (phoneLayout()) phoneSide.see(CHAT_PANEL);
        else showChat();
      }}
      models={(section = "chat") => (close(), settingsSection.ask(section), showSettings())}
    />
  );
}
