import { expect, it } from "vitest";
import { fits } from "./chat-store.ts";
import { blobOf } from "./images.ts";
const video = (n: number) => ({ kind: "image", image: { mediaType: "image/jpeg", data: "a" }, video: { mediaType: "video/mp4", data: "a".repeat(n) } }) as never;
it("two long videos don't go with one message; one alone, or two short ones, do (Q0390)", () => {
  expect(() => fits([video(9_000_000)], video(9_000_000))).toThrow("Send that first");
  fits([], video(16_000_000));
  fits([video(3_000_000)], video(3_000_000));
});
it("a video's address gives its bytes and its kind", async () => {
  const b = blobOf("data:video/mp4;base64,AAEC");
  expect([b.type, [...new Uint8Array(await b.arrayBuffer())]]).toEqual(["video/mp4", [0, 1, 2]]);
});
