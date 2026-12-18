/**
 * An agent asked to plot a file (D0497): open_tab "plot" still opens any file, and when it has nothing to plot the
 * answer says why (the server's `plot.why`, from the file's first 64 kB), so the agent doesn't tell the person
 * it's plotted. No model, no server.
 */
import { describe, expect, it } from "vitest";
import { plotOpenWhy } from "@zhinu/core";
import { runTool, type ToolContext } from "./tools.ts";

const files: Record<string, string> = {
  "exports/bom.csv": "Refs,Value,Footprint,Qty,DNP\nR1,10k,R_0603,1,\nC1,100n,C_0603,1,\n",
  "captures/scope.csv": "time (s),CH1 [V]\n0,0\n1e-6,0.5\n2e-6,1\n",
};

function ctx() {
  const opened: unknown[] = [];
  const c: ToolContext = {
    call: (async (method: string, params: { fileId: string }) => {
      if (method === "view.openTab") return opened.push(params), { delivered: 1 };
      // The server's plot.why: the open-on-purpose judge on the file's head (plot-sources.ts openWhyOfFile).
      if (method === "plot.why") {
        const text = files[params.fileId.replace(/^disk:design:/, "")];
        if (text === undefined) throw new Error("no such file");
        const why = plotOpenWhy(text);
        return why ? { why } : {};
      }
      throw new Error(`not in this test: ${method}`);
    }) as ToolContext["call"],
    project: async () => undefined,
  };
  return { c, opened };
}

describe("open_tab plot with a file (D0497)", () => {
  it("opens a BOM anyway and says why there's nothing to plot", async () => {
    const { c, opened } = ctx();
    const r = await runTool("open_tab", { tab: "plot", file: "exports/bom.csv" }, c);
    expect(r.isError).toBe(false);
    expect(opened).toHaveLength(1);
    expect(r.text).toBe("Opened the plot tab (exports/bom.csv) in the person's view. It has nothing to plot: only 1 numeric column: this looks like a BOM. The Plot window says so; plot a capture, a run's out.raw or a CSV of numbers instead.");
  });

  it("says nothing more for a capture, a raw file or a file it can't read", async () => {
    const { c } = ctx();
    expect((await runTool("open_tab", { tab: "plot", file: "captures/scope.csv" }, c)).text).toBe("Opened the plot tab (captures/scope.csv) in the person's view.");
    expect((await runTool("open_tab", { tab: "plot", file: "sim/run-1/out.raw" }, c)).text).toBe("Opened the plot tab (sim/run-1/out.raw) in the person's view.");
    expect((await runTool("open_tab", { tab: "plot", file: "gone.csv" }, c)).text).toBe("Opened the plot tab (gone.csv) in the person's view.");
  });
});
