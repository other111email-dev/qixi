/** A Qixi with sign-in and an empty knowledge base for the phone specs of Q0260, and a phone signed in to it. */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContextOptions, devices, expect, type Page } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import { saysOk } from "../../../packages/server/src/safety/says-ok.fixture.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const { defaultBrowserType: _p, ...PIXEL } = devices["Pixel 7"]!;
export interface PhoneQixi {
  base: string;
  link: string;
  phone(browser: Browser, more?: BrowserContextOptions): Promise<Page>;
  signIn(p: Page, link: string): Promise<void>;
  session(p: Page): Promise<SessionClient>;
  /** Another link, asked for by somebody signed in. */
  invite(by: Page, person: string, level: "owner" | "editor" | "viewer"): Promise<string>;
  stop(): Promise<void>;
}
export async function phoneQixi(port: number, name: string, extra: NodeJS.ProcessEnv = {}): Promise<PhoneQixi> {
  const base = `http://localhost:${port}`, tmp = e2eTmp(`${name}-`), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  const server: ChildProcess = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(port), QIXI_SIGN_IN: "1", ANTHROPIC_API_KEY: "", ...extra }, stdio: ["ignore", "pipe", "inherit"] });
  const link = await new Promise<string>((ok, no) => {
    let said = "";
    server.stdout!.on("data", (d) => {
      said += d;
      const m = /\/sign-in#([\w-]{43})/.exec(said);
      if (m) ok(`${base}/sign-in#${m[1]}`);
    });
    server.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
  });
  const session = async (p: Page): Promise<SessionClient> => {
    const cookie = (await p.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
    const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: base } } as never); } };
    return saysOk(await connectSession(`ws://localhost:${port}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000));
  };
  return {
    base, link, session,
    phone: async (browser, more = {}) => {
      const p = await (await browser.newContext({ ...PIXEL, ...more })).newPage();
      p.setDefaultTimeout(20_000);
      return p;
    },
    signIn: async (p, to) => {
      await p.goto(to);
      await p.getByRole("button", { name: /^Sign in/ }).click();
      await expect(p.locator(".phone-foot")).toBeVisible({ timeout: 60_000 });
    },
    invite: async (by, person, level) => {
      const c = await session(by);
      try {
        return `${base}${(await c.call("access.invite", { person, level })).path}`;
      } finally {
        c.close();
      }
    },
    stop: () => endServer(server) as Promise<void>,
  };
}
export async function shot(p: Page, name: string): Promise<void> {
  if (!process.env.QIXI_SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(200);
    await p.screenshot({ path: `${process.env.QIXI_SHOTS}/${name}-${colorScheme}.png` });
  }
}
