/** New cells' folder names (batch 26 d9, D0471): slugs, as mockup M1 §2 draws them. */
import { describe, expect, it } from "vitest";
import { cellFolderName } from "./cell-folder.ts";

describe("cellFolderName", () => {
  it("makes the mockup's slug from the typed name", () => {
    expect(cellFolderName("Tube preamp")).toBe("tube-preamp");
    expect(cellFolderName("ECC83 preamp")).toBe("ecc83-preamp");
    expect(cellFolderName("  My  Divider / v2: final?  ")).toBe("my-divider-v2-final");
    expect(cellFolderName("Préampli à lampes")).toBe("preampli-a-lampes");
    expect(cellFolderName("rc_filter")).toBe("rc_filter");
    expect(cellFolderName("放大器 板")).toBe("放大器-板");
    expect(cellFolderName("../..")).toBe("cell");
    expect(cellFolderName("")).toBe("cell");
  });
});
