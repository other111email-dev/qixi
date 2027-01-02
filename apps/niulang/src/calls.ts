/**
 * How the page asks the session (batch 41 v1; Ben, 2026-12-20: "opening niulang or an item is slowest", and "yes
 * please" to "(a) only the waves before the first drawing count"): every read once, the item first.
 *
 *  - **Reads once.** The same read (method and params) asked again while nothing changed is answered from the first
 *    answer: two windows, React running an effect twice, a panel that reads again when the view redraws. "Changed" is
 *    any `kbChanged` or `kbInk` event (anyone's change to the knowledge base's files: an agent, another window, git), and
 *    any call this page sends that isn't a known read (its own change). A read in flight is shared too.
 *  - **The item first.** While the page opens an item (`holdSide()`), side panels' calls (ink, chat, files, kept
 *    measurements, mates, sketches, the review lens, the fit check) wait until the item is drawn (`releaseSide()`), so
 *    the server answers the item's own calls first and nothing a panel asks adds a wave before the first drawing. Any key
 *    or click lets them go at once (a person acting never waits on the first frame), and so does an open that fails.
 *
 * The cache (the batch 41 cache rule): bound READ_CACHE_MAX entries, the oldest dropped first (the bound is from the
 * measurement in docs/batch-41-reports/v1.md); emptied on every change above, when the connection closes and when the
 * page is shown again (batch 41 ra: a change no event tells of, like a board's layout, may have come meanwhile); an
 * answer that shows a board is never kept (showsBoard); it lives
 * in this page's memory only, so it is always safe to lose (a reload starts empty). Tested in calls.test.ts.
 */

/** Reads whose answer only changes when the knowledge base's files do (each said by a kbChanged or kbInk event). */
export const CACHED_READS = new Set([
  "niulang.items.list", "niulang.projects.list", "niulang.open", "niulang.item.get", "niulang.assembly.get", "niulang.body.get", "niulang.body.faces", "niulang.mesh.look",
  "niulang.measurements.get", "niulang.mates.get", "niulang.sketch.list", "niulang.review.last", "niulang.fit.check",
  "kb.ink.list", "kb.ink.get", "kb.ink.across.list",
  // Which examples are already in the knowledge base (Q0062): every Find a cell… and Add a cell asks (batch 46: 9 times an open).
  "examples.list",
]);

// `niulang.review.last` is kept like the rest though its answer also names an agent's last clash check, which the server
// keeps in memory only (kb-niulang/src/review.ts: no kbChanged). Not keeping it asked it three times per edit (the
// lens reads on several effects); the page being shown again forgets it (batch 41 ra, report finding 2).

/**
 * Reads shared only while they are on their way, never kept: asked again after the answer, they are sent again. The add-on
 * list is asked by three places as the page opens (the windows, the companion, the settings; batch 46). Which of the
 * person's own agents are connected (Qixi Q0490) the box asks as it opens; it is no change, so it empties nothing.
 */
const SHARED_IN_FLIGHT = new Set(["features.list", "rooms.own.programs"]);

/** Calls that change nothing in the knowledge base: they don't empty the cache (their answers aren't kept either). */
const NO_CHANGE = new Set([
  // Asked as every item opens; not kept, since putting its line away (prefs.set) changes the answer.
  "examples.newer",
  "hello", "view.pointed", "about.newer", "about.report", "projects.list", "niulang.view.set", "prefs.get", "prefs.set", "features.list", "session.map", "people.list", "pointer.set", "libraries.shared", "voice.status", "files.list",
  // Who is here, whose AI answers and the Server page (batch 49): none is about a cell, and the page asks every few seconds.
  "ai.mine", "ai.choose", "ai.ask", "ai.own.set", "ai.own.remove", "ai.programs", "ai.program.add", "ai.program.code", "ai.program.antigravity", "ai.program.end", "ai.state", "ai.offered", "ai.key.save", "ai.key.remove",
  "ai.model.save", "ai.model.limits", "ai.model.remove", "ai.person", "ai.more", "ai.off", "server.state", "server.stop", "access.list", "access.invite", "access.setLevel", "access.removePerson", "access.removeDevice", "access.cancelInvite", "access.me", "access.unlink", "access.signOutPerson", "access.signOutOwn", "access.accountMine",
  "chat.status", "chat.agent", "chat.list", "chat.history", "chat.now", "niulang.sketch.get", "niulang.intent.about", "niulang.why",
  "niulang.params.get", "niulang.mass.get", "niulang.make.get", "niulang.make.check", "niulang.strength.get", "niulang.strength.field", "niulang.strength.run", "niulang.strength.stop", "niulang.vibration.get", "niulang.vibration.field", "niulang.vibration.run", "niulang.heat.get", "niulang.heat.field", "niulang.heat.run", "niulang.motion.get", "niulang.motion.frames", "niulang.motion.run", "niulang.motion.export", "niulang.motion.scene", "niulang.motion.drive", "niulang.motion.steer", "niulang.motion.driving", "niulang.motion.park", "niulang.motion.stop", "niulang.engine.get", "niulang.slicer.get", "niulang.slicer.set", "niulang.slicer.slice", "niulang.slicer.open", "niulang.slicer.stop", "niulang.slicer.now", "niulang.slicer.save", "niulang.route.get", "niulang.route.cables", "niulang.library.find", "niulang.library.uses",
  "niulang.across", "niulang.interface.propose", "niulang.review.before", "niulang.walkthrough.get", "niulang.walkthrough.play", "niulang.mate.hit", "kb.whiteboard.list", "kb.whiteboard.get",
]);

/**
 * Whether an answer shows a board (batch 41 ra): a board cell's view (`item.get`, `niulang.open`) or an assembly with
 * one in it. A board is read from its KiCad / Zhinü layout files, which aren't the model files the server watches
 * (server/src/kb-watch.ts MODEL_FILE), so no kbChanged says it changed (Zhinü's layout edited in another tab, an
 * agent routing it). Such answers, and the other reads about the same cell, are only shared while in flight, never kept.
 */
export function showsBoard(answer: unknown): boolean {
  const a = answer as { board?: unknown; item?: { board?: unknown }; instances?: { view?: { board?: unknown } }[]; assembly?: { instances?: { view?: { board?: unknown } }[] } } | null;
  if (!a || typeof a !== "object") return false;
  const inst = a.instances ?? a.assembly?.instances ?? [];
  return !!a.board || !!a.item?.board || inst.some((i) => !!i.view?.board);
}

/**
 * Side panels' calls: held while an item opens, until it is drawn (Ben's (a)). Never what the first frame needs.
 * `chat.status` is not held: the chat box shows the model from the start, and saying "no model chosen" while the item
 * draws would be wrong, not just late (it goes in the first wave, adding no wave).
 */
export const SIDE_CALLS = new Set([
  "kb.ink.list", "kb.ink.get", "kb.ink.across.list", "chat.agent", "chat.list", "chat.history", "voice.status", "files.list", "rooms.list", "tasks.list", "tasks.here",
  "session.map", "people.list", "libraries.shared", "prefs.set", "niulang.view.set", "niulang.measurements.get", "niulang.mates.get", "niulang.sketch.list",
  "niulang.review.last", "niulang.fit.check", "niulang.engine.get", "examples.list", "examples.newer",
]);

/**
 * How many answers the cache keeps at most. Measured (batch 41 v1, tests/e2e/niulang/b41-v1-open-waves.spec.ts, its
 * report docs/batch-41-reports/v1.md): one open keeps 7–8 answers; switching among five cells with no change between
 * kept 21. The bound is about three times that, so a dozen cells visited between two changes are still answered from
 * it; each answer is one the page already holds in its own state, so the bound mostly caps stale-but-unused ones.
 */
export const READ_CACHE_MAX = 64;

export interface CallsWrapper<C> {
  client: C;
  /** Hold side calls until `releaseSide()` (the page is opening an item). */
  holdSide(): void;
  /** The item is drawn (or won't be): side calls go. */
  releaseSide(): void;
  /** Whether side calls are held now (an item is opening). */
  holding(): boolean;
  /** Forget every kept answer (the page is shown again: what changed meanwhile may say nothing, batch 41 ra). */
  forget(): void;
  /** For tests and the report: how many answers are kept now, and the most ever kept. */
  cacheSize(): { now: number; max: number };
  /**
   * For the browser tests (batch 41 fx6): calls this page has asked and not had answered yet, held ones included. With
   * `holding()` false and this 0 the page has everything it asked for, so a test checks what it shows instead of
   * guessing how long the server takes under load.
   */
  inFlight(): number;
}

/** What the wrapper needs of a session client (a SessionClient, or a test's fake). */
type AnyClient = { call(method: string, params: never): Promise<unknown>; on(event: "kbChanged" | "kbInk" | "features", fn: (data: never) => void): () => void; closed: Promise<void> };

/** `client`: a session client (SessionClient), or anything with its `call`, `on` and `closed` (AnyClient). */
export function wrapCalls<C extends object>(client0: C, opts: { max?: number; input?: (fn: () => void) => void; shown?: (fn: () => void) => void } = {}): CallsWrapper<C> {
  const raw = client0 as unknown as AnyClient;
  const max = opts.max ?? READ_CACHE_MAX;
  const cache = new Map<string, Promise<unknown>>();
  let most = 0;
  let gen = 0;
  let flying = 0;
  const counted = <T>(p: Promise<T>): Promise<T> => {
    flying++;
    const done = () => { flying--; };
    p.then(done, done);
    return p;
  };
  const flight = new Map<string, Promise<unknown>>();
  const clear = () => {
    cache.clear();
    flight.clear();
    gen++;
  };
  // First listeners on the client, so every other listener's reads (run on the same event) miss the old answers.
  raw.on("kbChanged", clear);
  raw.on("kbInk", clear);
  raw.on("features", () => flight.clear());
  void raw.closed.then(clear);
  opts.shown?.(clear);
  // Cells whose answers show a board (showsBoard): their reads are never kept. Bounded by the cells of the knowledge
  // base; emptied with the page.
  const boardCells = new Set<string>();
  const aboutBoard = (params: unknown) => {
    const p = params as { item?: unknown; assembly?: unknown } | undefined;
    return (typeof p?.item === "string" && boardCells.has(p.item)) || (typeof p?.assembly === "string" && boardCells.has(p.assembly));
  };
  let held: { done: Promise<void>; go: () => void } | undefined;
  const releaseSide = () => {
    const h = held;
    held = undefined;
    h?.go();
  };
  opts.input?.(releaseSide);
  const send = (method: string, params: unknown) => {
    if (SHARED_IN_FLIGHT.has(method)) {
      const key = `${method}\u0000${JSON.stringify(params ?? {})}`;
      const going = flight.get(key);
      if (going) return going;
      const p = raw.call(method, params as never);
      flight.set(key, p);
      const landed = () => { if (flight.get(key) === p) flight.delete(key); };
      p.then(landed, landed);
      return p;
    }
    if (!CACHED_READS.has(method)) {
      if (!NO_CHANGE.has(method)) {
        // A change of this page's: what was read before it may be stale, and so may anything read while it runs.
        clear();
        return raw.call(method, params as never).finally(clear);
      }
      return raw.call(method, params as never);
    }
    const key = `${method}\u0000${JSON.stringify(params ?? {})}`;
    const kept = cache.get(key);
    if (kept) {
      // Newest last, so the oldest goes first when over the bound.
      cache.delete(key);
      cache.set(key, kept);
      return kept;
    }
    const at = gen;
    const p = raw.call(method, params as never);
    cache.set(key, p);
    while (cache.size > max) cache.delete(cache.keys().next().value!);
    most = Math.max(most, cache.size);
    // A failed read isn't kept (asked again, it is sent again); nor one a change overtook while it ran.
    const onlyInFlight = aboutBoard(params);
    p.then((r) => {
      if (showsBoard(r)) {
        const q = params as { item?: unknown; assembly?: unknown } | undefined;
        for (const id of [q?.item, q?.assembly]) if (typeof id === "string") boardCells.add(id);
      }
      if ((onlyInFlight || showsBoard(r) || gen !== at) && cache.get(key) === p) cache.delete(key);
    }, () => { if (cache.get(key) === p) cache.delete(key); });
    return p;
  };
  const call = (method: string, params: unknown) => {
    if (held && SIDE_CALLS.has(method)) return counted(held.done.then(() => send(method, params)));
    return counted(send(method, params));
  };
  const client = new Proxy(client0, { get: (t, k, r) => (k === "call" ? call : Reflect.get(t, k, r)) }) as C;
  return {
    client,
    holdSide() {
      if (held) return;
      let go!: () => void;
      const done = new Promise<void>((r) => (go = r));
      held = { done, go };
    },
    releaseSide,
    holding: () => !!held,
    forget: clear,
    cacheSize: () => ({ now: cache.size, max: most }),
    inFlight: () => flying,
  };
}
