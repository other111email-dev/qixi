/**
 * BigBeehive's code without Android (Checks.java), in this computer's own Java, against a throwaway Qixi:
 *   node apps/bigbeehive/checks/run.ts
 * Needs Java 11 or later with its compiler; no pages have to be built.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { selfSignedCert } from "../../../packages/server/src/lan.ts";
import { hiveServers } from "../../../tests/e2e/bigbeehive/servers.ts";
import { e2eTmp, runTmp } from "../../../tests/e2e/run-tmp.ts";

runTmp();
const here = import.meta.dirname, tmp = e2eTmp("hive-"), code = join(here, "../app/src/main/java/app/qixi/bigbeehive");
const bin = process.env["JAVA_HOME"] ? `${process.env["JAVA_HOME"]}/bin/` : "";
execFileSync(`${bin}java`, ["-m", "jdk.compiler/com.sun.tools.javac.Main", "-d", join(tmp, "cls"), ...["Json", "QixiRooms", "Rooms", "Said", "Setup", "Store", "Words", "Ws"].map((n) => join(code, `${n}.java`)), join(here, "app/qixi/bigbeehive/Checks.java")], { stdio: "inherit" });
const tls = selfSignedCert(["qixi.test"], ["127.0.0.1"]);
writeFileSync(join(tmp, "crt.pem"), tls.cert);
execFileSync(`${bin}keytool`, ["-importcert", "-noprompt", "-alias", "t", "-file", join(tmp, "crt.pem"), "-keystore", join(tmp, "trust.p12"), "-storetype", "PKCS12", "-storepass", "throwaway"], { stdio: "pipe" });
writeFileSync(join(tmp, "hosts"), "127.0.0.1 qixi.test\n127.0.0.1 other.test\n");
const s = await hiveServers(tls), ended = join(tmp, "ended");
let status = 1;
const watch = setInterval(() => existsSync(ended) && (s.endPrograms("Ben"), rmSync(ended)), 100);
try {
  const mei = await s.person("Mei", "editor");
  (await s.person("Ben", "editor")).close();
  await mei.call("rooms.write", { room: "general", text: "Hello from the server\n\n**bold** 織女" });
  await mei.call("rooms.write", { room: "general", text: "@Ben's agent secret question" });
  await mei.call("rooms.start", { title: "The amplifier" }).then((r) => mei.call("rooms.write", { room: r.id, text: "About it" }));
  writeFileSync(join(tmp, "setup.txt"), s.setup("Ben"));
  const run = spawn(`${bin}java`, ["-cp", join(tmp, "cls"), `-Djdk.net.hosts.file=${join(tmp, "hosts")}`, `-Djavax.net.ssl.trustStore=${join(tmp, "trust.p12")}`, "-Djavax.net.ssl.trustStorePassword=throwaway", "app.qixi.bigbeehive.Checks", join(tmp, "setup.txt"), "nowhere.test", ended], { stdio: "inherit" });
  status = await new Promise((ok) => run.on("exit", (c) => ok(c ?? 1)));
  if ([...s.keys].some((k) => s.q.log().includes(k) || s.asked.join().includes(k))) (console.log("FAILS a key is in the server's log or in an address"), (status = 1));
  mei.close();
} finally {
  clearInterval(watch);
  await s.stop();
}
process.exit(status);
