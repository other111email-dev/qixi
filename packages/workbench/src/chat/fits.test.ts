import { expect, it } from "vitest";
import { tooMuch } from "./chat-store.ts";
import { blobOf } from "./images.ts";
const video = (n: number) => ({ kind: "image", image: { mediaType: "image/jpeg", data: "a" }, video: { mediaType: "video/mp4", data: "a".repeat(n) } }) as never;
it("two long videos don't go with one message, nor a ninth thing; one alone, or two short ones, do (Q0390)", () => {
  expect(tooMuch([video(9_000_000), video(9_000_000)])).toContain("too large");
  expect(tooMuch(Array(9).fill(video(1)))).toContain("At most 8");
  expect([tooMuch([video(16_000_000)]), tooMuch([video(3_000_000), video(3_000_000)]), tooMuch(Array(8).fill(video(1)))]).toEqual([undefined, undefined, undefined]);
});
it("a video's address gives its bytes and its kind", async () => {
  const b = blobOf("data:video/mp4;base64,AAEC");
  expect([b.type, [...new Uint8Array(await b.arrayBuffer())]]).toEqual(["video/mp4", [0, 1, 2]]);
});
