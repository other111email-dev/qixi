/** Without a connection nothing passes for a reading of now, and a run isn't "playing" (D0534, review 15b T1, T3). */
import type { LabSupplyChannel, LiveState } from "@zhinu/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { follow } from "../code/use-live.ts";
import { type DeviceRow, SendBox, unlinked } from "./LabConsole.tsx";
import { BenchLost, BenchPlace, ChannelCard, SuppliesNotConnected } from "./SupplyConsole.tsx";

// role.ts reads the page's address when it loads.
vi.hoisted(() => vi.stubGlobal("location", { search: "", href: "http://localhost/" }));

const on: LabSupplyChannel = { channel: 1, volts: 5, currentLimit: 0.5, output: true, mode: "CV", measuredVolts: 4.998, measuredCurrent: 0.12 } as LabSupplyChannel;
const card = (gone: boolean) => renderToStaticMarkup(createElement(ChannelCard, { id: "psu", c: on, client: { call: vi.fn() } as never, serial: "", gone }));

it("a supply's channel: the last reading is marked as that, and its output can't be worked from here", () => {
  const live = card(false), lost = card(true);
  expect(live).toContain('class="supply-card on"');
  expect(live).not.toMatch(/disabled|last read/);
  expect(lost).toContain('class="supply-card gone"');
  expect(lost).toContain("last read, connection lost");
  expect(lost).toContain("was on");
  expect(lost).toContain("4.998 V");
  expect(lost.match(/<button[^>]*disabled/g)).toHaveLength(2); // Set, Turn off
});

it("says in plain sight that outputs may still be on, where there is a supply", () => {
  expect(renderToStaticMarkup(createElement(BenchLost, { supply: true }))).toMatch(/role="alert".*Outputs may still be on.*switch them off at the supply itself/);
  expect(renderToStaticMarkup(createElement(BenchLost, { supply: false }))).not.toContain("Outputs");
});

it("away from Qixi's computer, says whose instruments these are (Q0098)", () => {
  expect(renderToStaticMarkup(createElement(BenchPlace, { host: "qixi.example.com" }))).toContain("Instruments at the Qixi server (qixi.example.com), not at this computer.");
});

it("names each saved supply that isn't connected, and only those", () => {
  const row = (id: string, x: object) => ({ id, name: id, kind: "supply", connection: { transport: "tcp" }, ...x });
  const rows = [
    row("after restart", {}), row("no answer", { link: { state: "off", note: "refused" } }), row("connected", { link: { state: "connected" } }),
    row("by hand", { connection: { transport: "manual" } }), row("meter", { kind: "dmm" }),
  ] as unknown as DeviceRow[];
  const text = renderToStaticMarkup(createElement(SuppliesNotConnected, { rows })).replace(/<\/p>/g, "\n").replace(/<[^>]*>/g, "");
  expect(text).toBe("after restart not connected: its outputs may be on.\nno answer not connected: its outputs may be on.\n");
});

it("the send pill has no green dot, and can't be sent to", () => {
  const rows = [{ id: "psu", name: "Supply", kind: "supply", connection: { transport: "tcp" }, link: { state: "connected" } }] as unknown as DeviceRow[];
  const pill = (r: DeviceRow[]) => renderToStaticMarkup(createElement(SendBox, { client: {} as never, rows: r, consoles: [], target: "psu", onTarget: () => undefined }));
  expect(pill(rows)).toContain("lab-dot good");
  expect(pill(unlinked(rows))).toContain("lab-dot off");
  expect(pill(unlinked(rows))).toContain("not connected");
});

it("a live run is no longer shown once the connection is gone", async () => {
  let close!: () => void, tell!: (s: LiveState) => void;
  const run = { id: "r1", status: "playing" } as LiveState, seen: (LiveState | null)[] = [];
  const client = { on: (_: string, f: typeof tell) => ((tell = f), () => undefined), call: async () => ({ state: run }), closed: new Promise<void>((r) => (close = r)) };
  follow(client as never, (s) => seen.push(s));
  await Promise.resolve();
  tell(run);
  expect(seen.at(-1)).toBe(run);
  close();
  await client.closed;
  await Promise.resolve();
  expect(seen.at(-1)).toBeNull();
});
