/**
 * Zhinü's ink store for the shared ink layer (@qixi/workbench, batch 9, D0227): ink is the open design's
 * ink overlays, changed through `dispatch` (one change, one batch of commands: D0107's one stroke, one
 * undo step), described by what it marks on the design (describeInk), and sheet ink follows its part (D0128).
 */
import { describeInk, describePlace, followStrokes, inkAnchor, inkLifetime, type InkDescription, type InkSpace, isDesignSpace, type NetlistResult, type Overlay, placeName, type Project, type SessionClient, type Stroke } from "@zhinu/core";
import type { DrawTarget, InkMark, InkStore, NewInk } from "@qixi/workbench";
import { viewerFor } from "../board/api.ts";
import { undoRedo } from "../undo-note.ts";

type Ink = Overlay & { ink: NonNullable<Overlay["ink"]> };

const addCommand = ({ space, strokes }: NewInk) => ({ type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(space, strokes[0]!), lifetime: inkLifetime(space), group: "ink", ink: { strokes, space } } });

/** The ink marks of a design's overlays (in overlay order), with who drew them and when. */
export function marksOf(project: Pick<Project, "overlays" | "provenance"> | undefined): InkMark[] {
  return Object.values(project?.overlays ?? {})
    .filter((o): o is Ink => o.kind === "ink" && !!o.ink)
    .map((o) => {
      const p = project!.provenance[o.uuid];
      return { id: o.uuid, space: o.ink.space, strokes: o.ink.strokes, by: p?.createdBy.id ?? "", origin: p?.createdBy.kind === "agent" ? ("ai" as const) : ("human" as const), kept: o.lifetime !== "session", ...(p?.createdAt ? { at: p.createdAt } : {}) };
    });
}

export function zhinuInkStore(o: {
  client: SessionClient | undefined;
  project: Project | undefined;
  netlist: Pick<NetlistResult, "itemNets"> | undefined;
  /** The marks (memoised on the project's overlays, so the same array until they change). */
  marks: InkMark[];
}): InkStore {
  const { client, project } = o;
  const dispatch = (commands: unknown[], why = "ink") => {
    // No session (offline): nothing is sent, as before the move.
    if (!client) return Promise.resolve({ created: [] as string[] });
    return client.call("dispatch", { commands: commands as never, why });
  };
  const change = (c: { erase: string[]; add: NewInk[] }) => dispatch([...c.erase.map((uuid) => ({ type: "overlay.remove", args: { uuid } })), ...c.add.map(addCommand)]).then((r) => r.created);
  /** The overlays of marks (a stroke being drawn isn't one yet: made up from the mark, as before). */
  const overlaysOf = (marks: InkMark[]): Overlay[] => marks.map((m) => project?.overlays[m.id] ?? ({ uuid: m.id, kind: "ink", anchor: inkAnchor(m.space, m.strokes[0]!), ink: { strokes: m.strokes, space: m.space } } as unknown as Overlay));
  return {
    marks: () => o.marks,
    // The design view re-renders when the project changes and passes a new store.
    subscribe: () => () => undefined,
    add: (ink) => change({ erase: [], add: [ink] }).then((ids) => ids[0]!),
    erase: (ids) => change({ erase: ids, add: [] }).then(() => undefined),
    change,
    openCell: () => client?.hello.designId,
    async saved(cell) {
      const s = await client?.call("state.get", { shareLibSymbols: true });
      return s?.designId !== cell ? undefined : new Set(Object.values(s.project.overlays).flatMap((v) => v.ink?.strokes.map((k) => k.id) ?? []));
    },
    shown: (m): Stroke[] => (m.space.type === "sheet" && project ? followStrokes(project, m.strokes) : m.strokes),
    editText: (m, stroke, text) => {
      const was = stroke.by?.kind === "agent" ? ` (written by ${stroke.by.model ?? "an agent"})` : "";
      return dispatch([{ type: "ink.stroke.edit", args: { uuid: m.id, id: stroke.id, text } }], text ? `edited Draw text "${stroke.text ?? ""}"${was} → "${text}"` : `deleted Draw text "${stroke.text ?? ""}"${was}`).then(() => undefined);
    },
    // Your own design step, with the note on what it undid (D0362).
    undoOther: (which) => void undoRedo(client, which, false, true),
    describe: (space: InkSpace, marks: InkMark[], t: DrawTarget | undefined): InkDescription => {
      // No cell: what lies under it in the window, in words.
      if (!project) return describePlace(space, marks.flatMap((m) => m.strokes), t?.info?.(space) ?? { name: t?.name(space) ?? placeName(space) });
      const list = overlaysOf(marks);
      if (t?.describe && isDesignSpace(space)) return t.describe(list);
      const board = space.type === "board" ? viewerFor().get().board : undefined;
      return describeInk(project, list, o.netlist ?? { itemNets: new Map() }, board, (sp) => t?.info?.(sp) ?? { name: t?.name(sp) ?? placeName(sp) });
    },
  };
}
