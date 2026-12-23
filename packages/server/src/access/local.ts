/**
 * Whether a request comes from this computer, and under which name (D0076, Q0051, Q0058). Apart from index.ts so the
 * gate, the API and the session read one rule.
 */
import type { IncomingMessage } from "node:http";

/** What a reverse proxy or tunnel adds to a request it passes on. A browser or the bridge here sends none of them. */
const PROXY_HEADERS = /^(forwarded|via|x-real-ip|x-client-ip|x-cluster-client-ip|true-client-ip|x-original-.*|x-forwarded(-.*)?|x-envoy-.*|cf-.*|fly-.*|tailscale-.*|ngrok-.*|x-arr-.*|x-amzn-trace-id)$/;

/** The connection itself is from this computer (a program here, which may be a proxy speaking for someone else). */
export function fromLoopback(req: IncomingMessage): boolean {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket?.remoteAddress ?? "");
}

/**
 * A reverse proxy or tunnel on this computer passed it on (Q0058): one of its headers, or HTTP/1.0 (nginx's
 * `proxy_pass` without further settings sends that and no header). A proxy set up to speak HTTP/1.1 and to add
 * nothing can't be told from a program here; whoever puts a proxy in front turns sign-in on, where nothing is "local".
 */
export function proxied(req: IncomingMessage): boolean {
  return req.httpVersion === "1.0" || Object.keys(req.headers).some((h) => PROXY_HEADERS.test(h));
}

/** Whether a request comes from this computer (the session and its API refuse other machines, D0076): never one a proxy passed on. */
export function isLocal(req: IncomingMessage): boolean {
  return fromLoopback(req) && !proxied(req);
}

/**
 * Whether a WebSocket's Origin may use the session from this computer (Q0051): none (a program, not a page), or a
 * page from localhost, 127.0.0.1 or [::1] on any port (Zhinü's and Niulang's own pages, their dev servers). Any other
 * site, `null` (a file or a sandboxed frame) and anything unparsable are refused.
 */
export function localOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === "") return true;
  try {
    const u = new URL(origin);
    return (u.protocol === "http:" || u.protocol === "https:") && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Whether a request's Host names this computer (batch 40 review rq, DNS rebinding): localhost, 127.0.0.1 or [::1] on any
 * port, or no Host at all. A browser always sends the name it used, so a page of another site
 * whose DNS name was pointed at 127.0.0.1 (same origin to the browser, so it could read the answers) says its own name
 * and is refused. Applies to requests from this computer; signed-in devices are checked by their cookie.
 */
export function localHost(host: string | undefined): boolean {
  if (host === undefined) return true;
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

/** Whether a page's Origin is this very server, by the name the browser used for it. */
export function sameOrigin(req: IncomingMessage): boolean {
  const { origin, host } = req.headers;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host.toLowerCase();
  } catch {
    return false;
  }
}
