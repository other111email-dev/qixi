import { expect, it } from "vitest";
import { wifiWaits, wifiWaitWords } from "./wifi-wait.ts";

const lines = (code: string) => wifiWaits({ "a.ino": code }).map((w) => w.line);
it("finds the loops that wait for Wi-Fi without end", () => {
  expect(lines("void setup() {\n  WiFi.begin(a, b);\n  while (WiFi.status() != WL_CONNECTED) {\n    delay(500);\n    Serial.print(\".\");\n  }\n}")).toEqual([3]);
  expect(lines("while (WL_CONNECTED != WiFi.status()) delay(1);")).toEqual([1]);
  expect(lines("while (!WiFi.isConnected());")).toEqual([1]);
  expect(lines("while (multi.run() != WL_CONNECTED) { delay(100); }")).toEqual([1]);
  expect(lines("void f() { if (x) { return; }\n do { delay(5); } while (WiFi.status() != WL_CONNECTED); }")).toEqual([2]);
});
it("leaves alone the ones that end, that aren't code, and that wait for something else", () => {
  for (const code of [
    "while (WiFi.status() != WL_CONNECTED && tries++ < 20) delay(500);",
    "while (WiFi.status() != WL_CONNECTED) { if (millis() > 8000) break; delay(50); }",
    "while (WiFi.waitForConnectResult() != WL_CONNECTED) { delay(5000); ESP.restart(); }",
    "do { if (n++ > 9) return; } while (WiFi.status() != WL_CONNECTED);",
    "// while (WiFi.status() != WL_CONNECTED) {}\nconst char *s = \"while (WiFi.status() != WL_CONNECTED);\";",
    "while (WiFi.status() == WL_CONNECTED) sendPage();",
    "while (!Serial) delay(1); if (WiFi.status() != WL_CONNECTED) retry();",
  ]) expect(lines(code), code).toEqual([]);
  expect(wifiWaits({ "notes.md": "while (WiFi.status() != WL_CONNECTED) {}" })).toEqual([]);
});
it("says where, and holds up with text that isn't a program", () => {
  expect(wifiWaitWords({ "car.ino": "\nwhile (WiFi.status() != WL_CONNECTED) {}" })).toEqual([expect.stringMatching(/without end at car\.ino, line 2\. Wi-Fi isn't simulated/)]);
  const t = performance.now();
  expect(wifiWaits({ "a.ino": "while(!WiFi.isConnected(".repeat(10_000) }).length).toBeLessThanOrEqual(50);
  expect(performance.now() - t).toBeLessThan(2000);
});
