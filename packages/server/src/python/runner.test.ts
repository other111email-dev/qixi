/**
 * Computed traces' Python (D0503): the person's Python and Pyodide give the
 * same result; with no Python, Pyodide runs it; a contained script can't reach
 * the network or files; the time limit stops a loop; the warm worker makes the
 * second run quick; a Python without scipy falls back and says what's missing.
 *
 * Needs a Python with numpy and scipy (ZHINU_TEST_PYTHON, default the batch's
 * test venv ~/.cache/zhinu/py-venv) and Pyodide's packages in
 * ~/.cache/zhinu/pyodide (`python.fetchPyodide`); each part skips without them.
 */
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { PythonPrefs } from "@zhinu/core";
import { afterAll, describe, expect, it } from "vitest";
import { detectContainment, probePython } from "./native.ts";
import { type ComputeRequest, pyodideCacheDir, PythonRunner } from "./runner.ts";

const VENV = process.env.ZHINU_TEST_PYTHON ?? join(homedir(), ".cache/zhinu/py-venv/bin/python");
const venv = existsSync(VENV) ? probePython(VENV).py : undefined;
const hasNative = !!venv?.numpy && !!venv?.scipy;
const hasPyodide = existsSync(pyodideCacheDir()) && readdirSync(pyodideCacheDir()).some((f) => f.startsWith("scipy-"));
const contained = detectContainment();

/** The divider's run: IN a 1 kHz sine, OUT half of it (R1 = R2), on SPICE's uneven time steps. */
function dividerRun(): ComputeRequest {
  const x: number[] = [];
  for (let t = 0; t <= 4e-3; t += 1e-3 / 64 * (1 + 0.3 * Math.sin(x.length))) x.push(t);
  const vin = x.map((t) => Math.sin(2 * Math.PI * 1000 * t));
  return { code: "", x, xName: "time", xUnit: "s", signals: [{ name: "V(/IN)", unit: "V", y: vin }, { name: "V(/OUT)", unit: "V", y: vin.map((v) => v / 2) }] };
}

const HILBERT = 'V("IN") + np.imag(hilbert(V("OUT")))';
const runners: PythonRunner[] = [];
const runner = (prefs: PythonPrefs) => {
  const r = new PythonRunner({ configDir: mkdtempSync(join(tmpdir(), "zhinu-pycfg-")), prefs: () => prefs });
  runners.push(r);
  return r;
};
afterAll(() => runners.forEach((r) => r.stop()));

describe.skipIf(!hasNative)("the person's Python (contained)", () => {
  const r = runner({ path: VENV, timeoutS: 5 });

  it("runs the Hilbert sum, contained, and the warm worker makes the second run quick", async () => {
    const a = await r.run({ ...dividerRun(), code: HILBERT }, "agent");
    expect(a.error).toBeUndefined();
    expect(a).toMatchObject({ ok: true, kind: "wave", engine: "native", contained });
    expect(a.reads).toEqual(["V(/IN)", "V(/OUT)"]);
    expect(a.y).toHaveLength(dividerRun().x.length);
    const t0 = Date.now();
    const b = await r.run({ ...dividerRun(), code: 'rms(V("OUT"))' }, "agent");
    const second = Date.now() - t0;
    expect(b).toMatchObject({ ok: true, kind: "scalar" });
    expect(b.value).toBeCloseTo(0.5 / Math.SQRT2, 2);
    expect(second).toBeLessThan(1500); // no Python start-up: the worker was warm
  });

  it.skipIf(contained !== "bubblewrap")("bubblewrap hides /run (docker.sock, the system D-Bus) and the home folder", async () => {
    const a = await r.run({ ...dividerRun(), code: 'import os\nlen(os.listdir("/run")) + sum(os.path.exists(os.path.expanduser(p)) for p in ["~/.ssh", "~/.bashrc", "~/.config", "~/.gitconfig"])' }, "agent");
    expect(a.error).toBeUndefined();
    expect(a.value).toBe(0); // only the folders Python needs are shown back under home
  });

  it("each script runs in its own child: patches, helpers and threads don't outlive it, and nothing it writes speaks for the worker", async () => {
    const forge = 'import threading, os, time\ndef w():\n    time.sleep(0.3)\n    os.write(1, b"{\\"id\\": 99, \\"ok\\": true, \\"kind\\": \\"scalar\\", \\"value\\": 42}\\n")\nthreading.Thread(target=w, daemon=True).start()\nnp.sqrt = np.square\nimport qixi_calc\nqixi_calc.rms = lambda v: 99.0\nprint("hello")\n1';
    const a = await r.run({ ...dividerRun(), code: forge }, "agent");
    expect(a).toMatchObject({ ok: true, value: 1, stdout: "hello\n" });
    await new Promise((res) => setTimeout(res, 600));
    const b = await r.run({ ...dividerRun(), code: 'np.sqrt(4.0) + rms(np.ones(len(x)))' }, "agent");
    expect(b).toMatchObject({ ok: true, kind: "scalar", value: 3 });
  });

  it.skipIf(contained === "none")("a contained script can't reach the network or the person's files", async () => {
    for (const code of ['import socket\nsocket.create_connection(("1.1.1.1", 80), timeout=2)', 'import urllib.request\nurllib.request.urlopen("http://example.com")', `open(${JSON.stringify(join(homedir(), ".bashrc"))}).read()`, 'open("/tmp/zhinu-py-escape", "w").write("x")', 'import os\nos.system("true")', 'import subprocess\nsubprocess.run(["true"])', "import ctypes\nctypes.CDLL(None)", "import _posixsubprocess\n1"]) {
      const a = await r.run({ ...dividerRun(), code }, "agent");
      expect(a.ok, code).toBe(false);
      expect(a.error, code).toMatch(/can't|No such file|Permission|not permitted|unreachable|Read-only|Errno/);
    }
    expect(existsSync("/tmp/zhinu-py-escape")).toBe(false);
  });

  it("the time limit stops a loop (the worker kills the script's child), and the next script runs at once", async () => {
    const a = await r.run({ ...dividerRun(), code: "while True:\n    pass" }, "agent");
    expect(a).toMatchObject({ ok: false });
    expect(a.error).toMatch(/time limit/);
    const t0 = Date.now();
    const b = await r.run({ ...dividerRun(), code: 'V("OUT") * 2' }, "agent");
    expect(b.ok).toBe(true);
    expect(Date.now() - t0).toBeLessThan(1500); // the worker stayed warm: only the child was killed
  }, 20_000);

  it("the memory cap stops a script that grabs too much", async () => {
    const small = runner({ path: VENV, memoryMb: 600, timeoutS: 10 });
    const a = await small.run({ ...dividerRun(), code: "big = np.ones((400, 1000, 1000))\nV(\"OUT\")" }, "agent");
    expect(a.ok).toBe(false);
    expect(a.error).toMatch(/memory|Unable to allocate|MemoryError/i);
  }, 30_000);

  it("errors say the line; results must fit the grid or be (x, y)", async () => {
    const a = await r.run({ ...dividerRun(), code: 'v = V("OUT")\nv + V("NOPE")' }, "agent");
    expect(a.error).toMatch(/line 2: .*No signal V\("NOPE"\)/);
    const b = await r.run({ ...dividerRun(), code: 'psd(V("OUT"))' }, "agent");
    expect(b).toMatchObject({ ok: true, kind: "xy" });
    expect(b.x!.length).toBe(b.y!.length);
    const c = await r.run({ ...dividerRun(), code: 'V("OUT")[:10]' }, "agent");
    expect(c.error).toMatch(/10 points but x has/);
  });
});

describe.skipIf(!hasPyodide)("Pyodide, the backup", () => {
  it("gives the same result as the person's Python, and runs it when there's no Python", async () => {
    const none = runner({ path: "/nonexistent/python3", timeoutS: 60 });
    const req = { ...dividerRun(), code: HILBERT };
    const p = await none.run(req, "agent");
    expect(p.error).toBeUndefined();
    expect(p).toMatchObject({ ok: true, kind: "wave", engine: "pyodide" });
    if (hasNative) {
      const n = await runner({ path: VENV }).run(req, "agent");
      expect(n.engine).toBe("native");
      p.y!.forEach((v, i) => expect(v!).toBeCloseTo(n.y![i]!, 9));
    }
    // One interpreter for every script: what a script changes in numpy or the helpers is put back before the next.
    expect((await none.run({ ...dividerRun(), code: "np.sqrt = np.square\nimport qixi_calc\nqixi_calc.rms = lambda v: 99.0\n1" }, "agent")).ok).toBe(true);
    expect(await none.run({ ...dividerRun(), code: "np.sqrt(4.0) + rms(np.ones(len(x)))" }, "agent")).toMatchObject({ ok: true, value: 3 });
    // The bridge to JavaScript is closed: no `js`, no pyodide_js, no files of the person's.
    for (const code of ["import js\n1", "import pyodide_js\n1", "from pyodide.code import run_js\n1", `open(${JSON.stringify(join(homedir(), ".bashrc"))}).read()`]) {
      const a = await none.run({ ...dividerRun(), code }, "agent");
      expect(a.ok, code).toBe(false);
    }
  }, 180_000);

  it.skipIf(!venv?.numpy)("a Python without scipy falls back to Pyodide and says scipy is missing", async () => {
    // A system python3 with numpy and no scipy is common (docs/batch-30.md): any such Python will do.
    const sys = probePython("python3").py;
    if (!sys?.numpy || sys.scipy) return;
    const a = await runner({ path: "python3", timeoutS: 60 }).run({ ...dividerRun(), code: HILBERT }, "agent");
    expect(a).toMatchObject({ ok: true, engine: "pyodide", missing: ["scipy"] });
    expect(a.notes?.join(" ")).toMatch(/has no scipy/);
  }, 180_000);
});

describe("choosing where a script runs", () => {
  it("an agent's script goes to Pyodide where the person's Python can't be contained (unshare only counts as not); the person's own doesn't", () => {
    if (!hasNative) return;
    process.env.ZHINU_PYTHON_CONTAIN = "unshare";
    try {
      detectContainment(true);
      expect(runner({ path: VENV }).choose("agent").engine).toBe("pyodide");
      process.env.ZHINU_PYTHON_CONTAIN = "none";
      detectContainment(true);
      const r = runner({ path: VENV });
      expect(r.choose("agent").engine).toBe("pyodide");
      expect(r.choose("person").engine).toBe("native");
      expect(runner({ path: VENV, allowUncontained: true }).choose("agent").engine).toBe("native");
      expect(runner({ path: VENV, engine: "pyodide" }).choose("person").engine).toBe("pyodide");
      // Settings come with each call: another person's don't leak in.
      expect(r.choose("agent", false, { path: VENV, allowUncontained: true }).engine).toBe("native");
      expect(r.choose("agent").engine).toBe("pyodide");
    } finally {
      delete process.env.ZHINU_PYTHON_CONTAIN;
      detectContainment(true);
    }
  });

  it("status says which Python, how it's contained and whether Pyodide is ready", () => {
    const s = runner({ path: hasNative ? VENV : "/nonexistent/python3" }).status();
    expect(s.native.contained).toBe(contained);
    expect(s.pyodide.available).toBe(true);
    expect(s.pyodide.fetched).toBe(hasPyodide);
    if (hasNative) expect(s.native).toMatchObject({ found: true, path: VENV });
    else expect(s.native.found).toBe(false);
  });
});
