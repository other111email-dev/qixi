/** To Google's or GitHub's page and back to where one was (Qixi Q0106; access/page.ts, BACK). `link`: adds the account to the person of this browser; else signs in with it. */
import type { SignInService } from "@zhinu/core";

/** Why it didn't begin, in words; undefined: the page is leaving. */
export async function goSignIn(service: SignInService, link: boolean): Promise<string | undefined> {
  try {
    const r = (await (await fetch("/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ service, ...(link ? { link } : {}) }) })).json()) as { ok: boolean; to?: string; error?: string };
    if (!r.ok || !r.to) return r.error ?? "That didn't work. Try again.";
    sessionStorage.setItem("qixi-after-sign-in", location.pathname + location.search + location.hash);
    location.assign(r.to);
    return undefined;
  } catch {
    return "Qixi didn't answer. Try again.";
  }
}
