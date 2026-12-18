/**
 * The computed-trace card's formulas (D0503) are valid KaTeX: every form the
 * Python → LaTeX printer makes renders with throwOnError, as does every note.
 */
import katex from "katex";
import { pythonToLatex } from "@zhinu/core";
import { describe, expect, it } from "vitest";

const FORMS = [
  'from scipy.signal import hilbert\nshifted = np.imag(hilbert(V("OUT")))\nresult = V("IN") + shifted',
  'np.sqrt(np.mean(V("OUT")**2))', 'rms(V("OUT"))', 'np.gradient(V("OUT"), x)', 'deriv(V("OUT"))', 'integ(I("R1"))', 'np.trapezoid(V("OUT"), x)',
  '(V("IN") - V("OUT")) / 1000', 'V("A") - (V("B") + V("C"))', '(V("A") + V("B")) * 2', '2 * V("A")', 'V("A")**2', '-V("A") * 1e-3', 'V("A") * 4.7e-9', 'V("A") * np.pi / 2',
  'np.abs(V("A"))', '20 * np.log10(np.abs(V("OUT") / V("IN")))', 'np.exp(-x / 1e-3)', 'np.sin(V("A"))', 'np.arctan(V("A"))', 'np.mean(V("A"))', 'np.max(V("A"))',
  'np.real(hilbert(V("A")))', 'np.angle(V("A"), deg=True)', 'np.fft.rfft(V("A"))', 'psd(V("OUT"), nperseg=512)', 'shift(V("OUT"), 90)', 'thd(V("OUT"), harmonics=5)',
  'risetime(V("OUT"))', 'falltime(V("OUT"))', 'cross(V("OUT"), 2.5, edge="rising")', 'frequency(V("OUT"))', 'S("CH_1 & $x") + V("amp/FB")', '(V("A"), V("B"))',
];

describe("computed-trace formulas render in KaTeX", () => {
  for (const code of FORMS) {
    it(code.split("\n").pop()!, () => {
      const r = pythonToLatex(code, { x: "t" });
      expect(() => katex.renderToString(r.latex, { throwOnError: true, displayMode: true })).not.toThrow();
      for (const n of r.notes) expect(() => katex.renderToString(n, { throwOnError: true })).not.toThrow();
    });
  }
});
