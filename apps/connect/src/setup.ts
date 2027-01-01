/**
 * After the line was pasted (Qixi Q0330): what is there, whose Qixi it is, whether it starts by itself, and it goes on by itself once an AI is ready. The code is
 * used first, since it is over after 15 minutes and getting an AI can take longer. Only then is it known whether this Qixi offers Claude Code (Q0470).
 */
export interface Steps {
  say(s?: string): void;
  yes(question: string): Promise<boolean>;
  /** What there is, each on a line: whether one can answer, and by which name it is known in Qixi. `wants`: which would do. `off`: one is there and can't be used. */
  look(quiet?: boolean): Promise<{ ready: boolean; says: string; wants?: string; answers?: string; off?: boolean }>;
  /** One that runs by itself ends for now; false: one in a window, which only the person can end. */
  pause(): Promise<boolean>;
  goOn(): void;
  pair(): Promise<boolean>;
  /** Whether the Qixi it is connected to now offers one that `look` may have left out before. */
  another?(): boolean;
  /** It started by itself before, for this same Qixi: an update, which keeps that without a question. */
  asBefore?(): boolean;
  start(): boolean;
  /** No longer by itself, as when it was so before and the answer is no now. */
  dont(): void;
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
  if (s.another?.()) now = await s.look();
  if (!now.ready) s.say(`\nNow ${now.wants ?? "Codex"}, as said above. This goes on by itself when it is ready. (Ctrl+C ends it; type qixi-connect to go on later.)`);
  for (let says = now.says; !now.ready; ) {
    // What a person does takes a while; one that is there but can't be used is asked less often, as that starts it.
    await s.wait(now.off ? 15_000 : 3000);
    now = await s.look(true);
    if (now.says !== says) s.say((says = now.says));
  }
  const answers = now.answers?.includes(" and ") ? `${now.answers} answer` : `${now.answers || "ChatGPT"} answers`;
  const byItself = s.asBefore?.() || await s.yes("\nStart by itself from now on, when you sign in to this computer?");
  if (!byItself) s.dont();
  if (byItself && s.start()) s.say(`\nReady. Go back to Qixi: ${answers} there now, on your phone too, while this computer is on and awake.`);
  else s.say(`\nReady. It runs now, in this window: ${answers} in Qixi, on your phone too, until you press Ctrl+C or close it.\nSo that it starts by itself: ~/.local/bin/qixi-connect start`);
  return true;
}
