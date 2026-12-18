import { describe, expect, it } from "vitest";
import type { Feature } from "@niulang/core";
import { featureIcon, MIRROR_ICON } from "./icons.tsx";

describe("tree icons (batch 26 d10, Niulang 0223)", () => {
  it("a mirror pattern is M1's mirror, other patterns the repeat", () => {
    const pat = (pattern: string) => ({ id: "p1", feature: "pattern", pattern, features: ["f1"] }) as unknown as Feature;
    expect(featureIcon(pat("mirror"))).toBe(MIRROR_ICON);
    expect(featureIcon(pat("linear"))).toBe("🔁");
    expect(featureIcon({ id: "f1", feature: "pad" } as unknown as Feature)).toBe("🧱");
  });
});
