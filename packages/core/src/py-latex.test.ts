/**
 * Python → LaTeX (D0503): every supported form prints as mathematics, anything
 * else falls back to the code; names come from the operands (Ben's examples).
 */
import { describe, expect, it } from "vitest";
import { badComputedName, nameFromCode, pythonToLatex, toLatexOrCode } from "./py-latex.ts";

const lx = (code: string, x?: string) => pythonToLatex(code, x ? { x } : {}).latex;

describe("pythonToLatex", () => {
  it("prints the mockup's script, variables put in, with the Hilbert note", () => {
    const code = 'from scipy.signal import hilbert\nshifted = np.imag(hilbert(V("OUT")))   # OUT, 90° later\nresult  = V("IN") + shifted';
    const r = pythonToLatex(code);
    expect(r.latex).toBe(String.raw`V(\text{IN}) + \mathcal{H}\left\{V(\text{OUT})\right\}`);
    expect(r.notes.join(" ")).toMatch(/Hilbert transform/);
    expect(lx('V("IN") + np.imag(hilbert(V("OUT")))')).toBe(r.latex);
  });

  it("signals: V, I, S and short names", () => {
    expect(lx('V("/OUT")')).toBe(String.raw`V(\text{OUT})`);
    expect(lx('V("V(/amp/FB)")')).toBe(String.raw`V(\text{amp/FB})`);
    expect(lx('I("R1")')).toBe(String.raw`I(\text{R1})`);
    expect(lx('S("CH_1")')).toBe(String.raw`\text{CH\_1}`);
  });

  it("RMS from np.sqrt(np.mean(v**2)) and from the helper", () => {
    expect(lx('np.sqrt(np.mean(V("OUT")**2))')).toBe(String.raw`\operatorname{RMS}\left(V(\text{OUT})\right)`);
    expect(lx('import numpy\nnumpy.sqrt(numpy.mean(V("OUT") * V("OUT")))')).toBe(String.raw`\operatorname{RMS}\left(V(\text{OUT})\right)`);
    expect(lx('rms(V("OUT"))')).toBe(String.raw`\operatorname{RMS}\left(V(\text{OUT})\right)`);
    expect(lx('np.sqrt(V("OUT"))')).toBe(String.raw`\sqrt{V(\text{OUT})}`);
  });

  it("derivatives and integrals against x, in the plot's x symbol", () => {
    expect(lx('np.gradient(V("OUT"), x)', "t")).toBe(String.raw`\frac{d}{dt}\left(V(\text{OUT})\right)`);
    expect(lx('deriv(V("OUT"))', "t")).toBe(String.raw`\frac{d}{dt}\left(V(\text{OUT})\right)`);
    expect(lx('integ(I("R1"))', "t")).toBe(String.raw`\int_{0}^{t}I(\text{R1})\,dt`);
    expect(lx('np.trapezoid(V("OUT"), x)', "t")).toBe(String.raw`\int V(\text{OUT})\,dt`);
  });

  it("arithmetic with precedence, fractions, powers and numbers", () => {
    expect(lx('(V("IN") - V("OUT")) / 1000')).toBe(String.raw`\frac{V(\text{IN}) - V(\text{OUT})}{1000}`);
    expect(lx('V("A") - (V("B") + V("C"))')).toBe(String.raw`V(\text{A}) - \left(V(\text{B}) + V(\text{C})\right)`);
    expect(lx('(V("A") + V("B")) * 2')).toBe(String.raw`\left(V(\text{A}) + V(\text{B})\right) \cdot 2`);
    expect(lx('2 * V("A")')).toBe(String.raw`2\,V(\text{A})`);
    expect(lx('V("A")**2')).toBe(String.raw`{V(\text{A})}^{2}`);
    expect(lx('-V("A") * 1e-3')).toBe(String.raw`-V(\text{A}) \cdot 10^{-3}`);
    expect(lx('V("A") * 4.7e-9')).toBe(String.raw`V(\text{A}) \cdot 4.7 \times 10^{-9}`);
    expect(lx('V("A") * np.pi / 2')).toBe(String.raw`\frac{V(\text{A}) \cdot \pi}{2}`);
  });

  it("functions: abs, log, exp, trig, mean, max, Re/Im, angle, FFT, PSD, shift and helpers", () => {
    expect(lx('np.abs(V("A"))')).toBe(String.raw`\left|V(\text{A})\right|`);
    expect(lx('20 * np.log10(np.abs(V("OUT") / V("IN")))')).toBe(String.raw`20\,\log_{10}\left(\left|\frac{V(\text{OUT})}{V(\text{IN})}\right|\right)`);
    expect(lx('np.exp(-x / 1e-3)', "t")).toBe(String.raw`e^{\frac{-t}{10^{-3}}}`);
    expect(lx('np.sin(V("A"))')).toBe(String.raw`\sin\left(V(\text{A})\right)`);
    expect(lx('np.mean(V("A"))')).toBe(String.raw`\overline{V(\text{A})}`);
    expect(lx('np.max(V("A"))')).toBe(String.raw`\max\left(V(\text{A})\right)`);
    expect(lx('np.real(hilbert(V("A")))')).toMatch(/\\operatorname\{Re\}.*\\mathcal\{A\}/);
    expect(lx('np.angle(V("A"), deg=True)')).toBe(String.raw`\angle_{\circ}\left(V(\text{A})\right)`);
    expect(lx('np.fft.rfft(V("A"))')).toBe(String.raw`\mathcal{F}\left\{V(\text{A})\right\}`);
    expect(lx('psd(V("OUT"), nperseg=512)')).toBe(String.raw`\operatorname{PSD}_{\text{nperseg}=512}\left(V(\text{OUT})\right)`);
    expect(lx('shift(V("OUT"), 90)')).toBe(String.raw`\mathcal{S}_{90^\circ}\left\{V(\text{OUT})\right\}`);
    expect(lx('thd(V("OUT"))')).toBe(String.raw`\operatorname{THD}\left(V(\text{OUT})\right)`);
    expect(lx('risetime(V("OUT"))')).toBe(String.raw`t_{\text{rise}}\left(V(\text{OUT})\right)`);
    expect(lx('cross(V("OUT"), 2.5, edge="rising")')).toBe(String.raw`\operatorname{cross}_{\text{rising}}\left(V(\text{OUT}) = 2.5\right)`);
    expect(lx('frequency(V("OUT"))')).toBe(String.raw`\operatorname{freq}\left(V(\text{OUT})\right)`);
    expect(lx('np.sqrt(I("R1")) + math.sqrt(2)')).toBe(String.raw`\sqrt{I(\text{R1})} + \sqrt{2}`);
  });

  it("a name held in a variable is put in like any other", () => {
    expect(lx('name = "OUT"\nV(name)')).toBe(String.raw`V(\text{OUT})`);
  });

  it("imports with aliases resolve", () => {
    expect(lx('import numpy as xp\nfrom scipy import signal as sg\nxp.imag(sg.hilbert(V("OUT")))')).toBe(String.raw`\mathcal{H}\left\{V(\text{OUT})\right\}`);
    expect(lx('from numpy import sqrt, mean\nsqrt(mean(V("OUT")**2))')).toBe(String.raw`\operatorname{RMS}\left(V(\text{OUT})\right)`);
  });

  it("anything else shows as code, never a guess", () => {
    for (const code of [
      'for i in range(3):\n    pass\nV("A")',
      'V("A")[10:]',
      'np.where(V("A") > 0, 1, 0)',
      'scipy.signal.savgol_filter(V("A"), 11, 3)',
      'np.gradient(V("A"))', // per sample, not per second
      'V("A") // 2',
      'def f(v):\n    return v\nf(V("A"))',
      'lambda v: v',
      'np.clip(V("A"), 0, 1)',
      'a = V("A")\n', // no result
      'V("A") if True else V("B")',
      'unknown_fn(V("A"))',
    ]) {
      const r = toLatexOrCode(code);
      expect(r.latex, code).toBeUndefined();
      expect(r.why, code).toBeTruthy();
    }
  });
});

describe("nameFromCode (D0503 point 5)", () => {
  it("names from the signals' names, as Ben's examples", () => {
    expect(nameFromCode('rms(V("OUT"))')).toBe("RMS(OUT)");
    expect(nameFromCode('np.sqrt(np.mean(V("/OUT")**2))')).toBe("RMS(OUT)");
    expect(nameFromCode('np.imag(hilbert(V("OUT")))')).toBe("OUT shifted 90°");
    expect(nameFromCode('from scipy.signal import hilbert\nshifted = np.imag(hilbert(V("OUT")))\nresult = V("IN") + shifted')).toBe("IN + (OUT shifted 90°)");
    expect(nameFromCode('shift(V("OUT"), 45)')).toBe("OUT shifted 45°");
    expect(nameFromCode('deriv(V("OUT"))')).toBe("d/dt(OUT)");
    expect(nameFromCode('psd(V("OUT"))')).toBe("PSD(OUT)");
    expect(nameFromCode('V("IN") - V("OUT")')).toBe("IN − OUT");
    expect(nameFromCode('(V("IN") - V("OUT")) / I("R1")')).toBe("(IN − OUT) / I(R1)");
    expect(nameFromCode('V("OUT")**2')).toBe("OUT²");
    expect(nameFromCode('V("A") * V("B")')).toBe("A × B");
  });
  it("can't name what it can't read", () => {
    expect(nameFromCode('np.where(V("A") > 0, 1, 0)')).toBeUndefined();
    expect(nameFromCode("for i in x: pass")).toBeUndefined();
  });
});

describe("badComputedName", () => {
  it("refuses code and generic names, accepts descriptive ones", () => {
    expect(badComputedName('V("IN") + np.imag(hilbert(V("OUT")))')).toMatch(/is code/);
    expect(badComputedName("expr1")).toMatch(/says nothing/);
    expect(badComputedName("")).toBeTruthy();
    for (const ok of ["RMS(OUT)", "OUT shifted 90°", "IN + (OUT shifted 90°)", "d/dt(OUT)", "V(IN) gain"]) expect(badComputedName(ok), ok).toBeUndefined();
  });
});

describe("review fixes: the formula can't show one thing while the script computes another (D0503 review fix 6)", () => {
  it("refuses lines that don't feed the result, foreign imports and out=", () => {
    for (const code of [
      'import builtins\njunk = builtins.setattr(np, "sqrt", np.square)\nresult = np.sqrt(V("A"))',
      'v = V("A")\nnp.copyto(v, 0)\nresult = np.sqrt(v)',
      'import os\nos.system("true")\nV("A")',
      'import os\nV("A")',
      'from os import system\nV("A")',
      'unused = V("B")\nV("A")',
      'np.sqrt(V("A"), out=V("A"))',
      'result = V("A")\nV("B")\nimport numpy',
    ]) {
      const r = toLatexOrCode(code);
      expect(r.latex, code).toBeUndefined();
    }
  });
  it("prints what Python returns: `result` when the last line isn't an expression", () => {
    expect(lx('result = V("A")\nimport numpy')).toBe(String.raw`V(\text{A})`);
    expect(lx('a = V("A")\nb = a * 2\nresult = b + V("C")')).toBe(String.raw`V(\text{A}) \cdot 2 + V(\text{C})`);
  });
  it("numbers in products: a dot before a number and around mantissa forms", () => {
    expect(lx("2 * 1.5e-3")).toBe(String.raw`2 \cdot 1.5 \times 10^{-3}`);
    expect(lx("2 * 3")).toBe(String.raw`2 \cdot 3`);
    expect(lx('1.5e-3 * V("A")')).toBe(String.raw`1.5 \times 10^{-3} \cdot V(\text{A})`);
    expect(lx('V("A") * (2 * V("B"))')).toBe(String.raw`V(\text{A}) \cdot \left(2\,V(\text{B})\right)`);
    expect(lx('(1.5e-3)**2')).toBe(String.raw`{\left(1.5 \times 10^{-3}\right)}^{2}`);
  });
});
