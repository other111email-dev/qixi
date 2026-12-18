/**
 * The HTTP API answers only this computer (D0076): another machine on the LAN gets
 * { refused: true }, never the design list, design files or the user's name, and
 * its page shows how to connect instead.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRoots } from "./designs.ts";
import { handleApi } from "./http.ts";

function call(path: string, remoteAddress: string, host?: string) {
  const req = { url: path, socket: { remoteAddress }, headers: host ? { host } : {} } as unknown as IncomingMessage;
  const out = { status: 200, body: "" };
  const res = {
    setHeader() {},
    set statusCode(s: number) {
      out.status = s;
    },
    end(b: string) {
      out.body = b;
    },
  } as unknown as ServerResponse;
  return { handled: handleApi(defaultRoots(join(import.meta.dirname, "../../..")), req, res), ...out };
}

describe("HTTP API", () => {
  it("lists designs for this computer", () => {
    for (const addr of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      const r = call("/api/designs", addr);
      expect(r.status).toBe(200);
      expect(Array.isArray(JSON.parse(r.body))).toBe(true);
    }
  });

  it("refuses other machines, for every API path", () => {
    for (const path of ["/api/designs", "/api/whoami", "/api/file?d=fixture%2Frc_filter&p=rc_filter.kicad_sch"]) {
      const r = call(path, "192.168.1.42");
      expect(r.handled).toBe(true);
      expect(r.status).toBe(403);
      expect(JSON.parse(r.body)).toEqual({ refused: true });
    }
  });

  it("refuses this computer's requests under another site's name (DNS rebinding, batch 40 review rq)", () => {
    for (const host of ["localhost:5173", "127.0.0.1:5173", "[::1]:5173", "localhost"]) expect(call("/api/whoami", "127.0.0.1", host).status).toBe(200);
    for (const host of ["rebind.evil.example:5173", "localhost.evil.example", "127.0.0.1.nip.io:5173"]) {
      const r = call("/api/designs", "127.0.0.1", host);
      expect(r.status).toBe(403);
      expect(JSON.parse(r.body)).toEqual({ refused: true });
    }
  });

  it("leaves anything that isn't /api/ to the next handler", () => {
    expect(call("/index.html", "192.168.1.42").handled).toBe(false);
  });
});
