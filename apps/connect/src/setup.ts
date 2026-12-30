/**
 * After the line was pasted (Qixi Q0330): what is there, whose Qixi it is, two questions, and it goes on by itself once Codex is ready. The code is
 * used first, since it is over after 15 minutes and getting Codex can take longer.
 */
import type { Look } from "./agent.ts";

export interface Steps {
  say(s?: string): void;
  yes(question: string): Promise<boolean>;
  /** What there is, each on a line: whether Codex can answer. */
  look(quiet?: boolean): Promise<{ ready: boolean; says: string; look?: Look }>;
  /** One that runs by itself ends for now; false: one in a window, which only the person can end. */
  pause(): Promise<boolean>;
  goOn(): void;
  pair(): Promise<boolean>;
  start(): boolean;
  /** No longer by itself, as when it was so before and the answer is no now. */
  dont(): void;
  /** Asks nothing: the yes was given. */
  codexToo(): Promise<string>;
  wait(ms: number): Promise<void>;
}

export async function setUp(s: Steps): Promise<boolean> {
  s.say("Qixi Connect");
  let told = false;
  while (!(await s.pause())) {
    if (!told) s.say("\nQixi Connect runs in another window. Press Ctrl+C there; this goes on by itself.");
    told = true;
    await s.wait(2000);
  }
  let now = await s.look();
  if (!(await s.pair())) {
    s.goOn();
    s.say("To try again, copy a new line in Qixi. To take the program away: qixi-connect remove");
    return false;
  }
  if (!now.ready) s.say("\nNow Codex, as said above. This goes on by itself when it is ready. (Ctrl+C ends it; type qixi-connect to go on later.)");
  for (let says = now.says; !now.ready; ) {
    // What a person does takes a while; one that is there but can't be used is asked less often, as that starts it.
    await s.wait(now.look?.off ? 15_000 : 3000);
    now = await s.look(true);
    if (now.says !== says) s.say((says = now.says));
  }
  const byItself = await s.yes("\nStart by itself from now on, when you sign in to this computer?");
  const codex = await s.yes("\nMay Codex also use Qixi when you open it yourself? This adds Qixi to Codex's settings.");
  if (!byItself) s.dont();
  if (codex) s.say(await s.codexToo());
  if (byItself && s.start()) s.say("\nReady. Go back to Qixi: ChatGPT answers there now, on your phone too, while this computer is on and awake.");
  else s.say("\nReady. Start it with \"qixi-connect run\" when you want it, and leave that window open. \"qixi-connect start\" makes it start by itself.");
  return true;
}
