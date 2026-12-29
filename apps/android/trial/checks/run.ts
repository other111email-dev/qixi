/**
 * The trial's code without Android (Checks.java) against the made-up OpenAI and a throwaway Qixi, in this computer's own Java:
 *   node apps/android/trial/checks/run.ts
 * Needs a JDK (11 or later) and Qixi's built pages (pnpm --filter @qixi/server-app build:pages).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { selfSignedCert } from "../../../../packages/server/src/lan.ts";
import { trialServers } from "../../../../tests/e2e/android/trial-servers.ts";
import { e2eTmp, runTmp } from "../../../../tests/e2e/run-tmp.ts";

runTmp();
const here = import.meta.dirname, tmp = e2eTmp("trial-"), code = join(here, "../src/main/java/app/qixi/mobile/trial");
const PLAIN = ["Agent", "Http", "Json", "Mcp", "Said", "SignIn", "Store", "Tools"].map((n) => join(code, `${n}.java`));
const bin = process.env["JAVA_HOME"] ? `${process.env["JAVA_HOME"]}/bin/` : "";
execFileSync(`${bin}java`, ["-m", "jdk.compiler/com.sun.tools.javac.Main", "-d", join(tmp, "cls"), ...PLAIN, join(here, "../src/madeup/java/app/qixi/mobile/trial/OpenAi.java"), join(here, "app/qixi/mobile/trial/Checks.java")], { stdio: "inherit" });

const tls = selfSignedCert(["qixi.test", "other.test"], ["127.0.0.1"]);
writeFileSync(join(tmp, "crt.pem"), tls.cert);
execFileSync(`${bin}keytool`, ["-importcert", "-noprompt", "-alias", "t", "-file", join(tmp, "crt.pem"), "-keystore", join(tmp, "trust.p12"), "-storetype", "PKCS12", "-storepass", "throwaway"], { stdio: "pipe" });
writeFileSync(join(tmp, "hosts"), "127.0.0.1 qixi.test\n127.0.0.1 other.test\n");
const s = await trialServers(tls);
let bad = false;
try {
  // A person with a device: the link opened as a browser does.
  const link = s.q.invite("Ada", "editor");
  await signIn(link);
  writeFileSync(join(tmp, "setup.txt"), s.setup("Ada"));
  const { spawn } = await import("node:child_process");
  const run = spawn(`${bin}java`, ["-cp", join(tmp, "cls"), `-Djdk.net.hosts.file=${join(tmp, "hosts")}`, `-Djavax.net.ssl.trustStore=${join(tmp, "trust.p12")}`, "-Djavax.net.ssl.trustStorePassword=throwaway", "app.qixi.mobile.trial.Checks", join(tmp, "setup.txt"), "7444", JSON.stringify({ name: "Trial cell" }), JSON.stringify({ part: "Device:R", at: { x: 50.8, y: 50.8 } })], { stdio: "inherit" });
  bad = (await new Promise((ok) => run.on("exit", ok))) !== 0;
  const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));
  // Qixi writes the file a moment after it answered.
  const look = () => files(s.kb).filter((f) => /trial.cell/i.test(f)).some((f) => /"ref":"R1".*"cell":"generic\/R"/.test(readFileSync(f, "utf8")));
  let drawn = false;
  for (let i = 0; i < 40 && !(drawn = look()); i++) await new Promise((ok) => setTimeout(ok, 250));
  console.log(drawn ? "ok    the resistor is in the cell on the server" : "FAILS no resistor on the server");
  bad ||= !drawn;
  const room = join(s.q.config, "rooms/general/messages.jsonl"), wrote = existsSync(room) && readFileSync(room, "utf8").includes("Hello from the trial");
  console.log(wrote ? "ok    the message is in General" : "FAILS no message in General");
  bad ||= !wrote;
  if (bad) console.log(s.q.log().slice(-3000));
} finally {
  await s.stop();
}
process.exit(bad ? 1 : 0);

async function signIn(link: string): Promise<void> {
  const { Agent, request } = await import("node:https");
  const u = new URL(link), body = JSON.stringify({ code: u.hash.slice(1), confirm: true });
  await new Promise<void>((ok, no) => request({ host: "127.0.0.1", port: u.port, path: "/sign-in", method: "POST", agent: new Agent({ rejectUnauthorized: false }), headers: { host: u.host, origin: u.origin, "content-type": "application/json", "content-length": body.length } }, (r) => {
    let t = "";
    r.on("data", (d) => (t += d)).on("end", () => (r.statusCode === 200 ? ok() : no(new Error(`sign-in: ${r.statusCode} ${t}`))));
  }).on("error", no).end(body));
}
