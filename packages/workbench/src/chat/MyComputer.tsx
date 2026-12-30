/**
 * "My computer" in the chat's AI list (Qixi Q0270): the person's own Codex or Antigravity, on their own computer, answers in this chat.
 * Connected once, on that computer, with the line that "Add an AI" makes. Its names, and what a browser that is new is told.
 */
import { type AiChoice, type AiMine, CONNECT_AIS, type ConnectMine } from "@zhinu/core";
import { NewHere } from "../kbs/NewHere.tsx";
import { useKbs } from "../kbs/kbs.ts";
import { modelWords } from "./model-words.ts";


export const isMyComputer = (c: AiChoice): boolean => c === "connect" || c.startsWith("connect:");
/** The AI that answers there, or the one that would. */
const chosenAi = (choice: AiChoice, c: ConnectMine) => (choice === "connect" ? (c.ais.find((a) => a.state === "ready") ?? c.ais.find((a) => a.state === "signedOut"))?.ai : c.ais.find((a) => `connect:${a.ai}` === choice)?.ai);
/** Which one that is, as the chat's list has it. */
export const pickedThere = (mine: AiMine): AiChoice => {
  const ai = isMyComputer(mine.choice) && mine.connect ? chosenAi(mine.choice, mine.connect) : undefined;
  return ai ? `connect:${ai}` : mine.choice;
};
/** The model that answered there last, as its program said. */
const modelOf = (mine: AiMine): string | undefined => mine.connect?.ais.find((a) => a.ai === chosenAi(mine.choice, mine.connect!))?.model;
/** Under the chat's box. */
export function myComputerName(mine: AiMine): string {
  const c = mine.connect, ai = c && chosenAi(mine.choice, c), model = c && modelOf(mine);
  if (!c?.has) return "My computer";
  return !c.connected ? "My computer · not connected" : ai ? `${CONNECT_AIS[ai]}${model ? ` (${modelWords(model)})` : ""} on my computer${mine.ready ? "" : " · not ready"}` : "My computer · not ready";
}

/** In a browser that is new: said, not left out. */
export function NewBrowser() {
  const kbs = useKbs();
  return (
    <div className="chat-consent" role="note" aria-label="My computer">
      <strong>My computer doesn't answer here yet: this browser is new.</strong>
      <NewHere kbs={kbs} />
      <p className="muted">Somebody else could have signed in as you, so nothing is sent to your computer from here before that.</p>
    </div>
  );
}
