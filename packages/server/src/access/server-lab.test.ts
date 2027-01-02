/** A trace kept from a shared scope on a server (Q0116, Q0059): its file counts for the day of whoever keeps it. */
import { mkdtempSync, statSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { serve } from "../index.ts";
import { DEFAULT_LIMITS } from "./server-mode.ts";
import { AccessStore } from "./store.ts";

const KB = (process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "lab";
const REPO = join(import.meta.dirname, "../../../..");
const web = (f: string) => import(pathToFileURL(join(REPO, "apps/zhinu/web/src/bench", f)).href);
const { usbStandIn } = await web("usb-stand-in.ts"), { UsbTmc } = await web("usb-tmc.ts");
const dayBytes = 40_000;

let http: Server, c: SessionClient;
beforeAll(async () => {
  http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { server: { origin: "https://q.example", host: "q.example", limits: { ...DEFAULT_LIMITS, dayBytes, freeBytes: 1 }, rulesLater: true } });
  const store = new AccessStore(), { token } = store.redeem(store.invite({ person: "Mei", level: "editor", by: "test" }).code, "")!;
  const headers = { host: "q.example", origin: "https://q.example", cookie: `__Host-qixi_device=${token}`, "x-forwarded-for": "203.0.113.9" };
  c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Mei" }, class extends WS {
    constructor(url: string) {
      super(url, { headers });
    }
  } as never);
});
afterAll(() => {
  c?.close();
  http.close();
});

it("once their files are as much as a day allows, no more is kept", async () => {
  const usb = await UsbTmc.open(usbStandIn({}).device, "linux");
  c.on("labAsk", async (q) => {
    const b = q.kind === "text" || q.kind === "bytes" ? Buffer.from(await usb.ask(q.cmd, 1000)) : undefined;
    void c.call("lab.shared.answer", { share: q.share, ask: q.ask, ...(q.kind === "text" ? { text: b!.toString() } : b ? { bytes: b.toString("base64") } : {}) });
  });
  const s = await c.call("lab.shared.start", {});
  const first = await c.call("lab.shared.capture", { id: s.id });
  expect(statSync(join(KB, first.path)).size).toBeGreaterThan(dayBytes);
  expect(await c.call("lab.shared.capture", { id: s.id }).then(() => "", (e: Error) => e.message)).toMatch(/as much as this server's owner allows in a day/);
}, 30_000);
