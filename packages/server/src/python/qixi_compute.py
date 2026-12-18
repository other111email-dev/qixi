"""
Run one computed trace (Zhinü D0503, batch 30 e9): the same code in the person's
Python (worker.py) and in Pyodide (pyodide-host.ts), so a script gives the same
result in both.

A request is plain JSON:
  {"code": "...", "x": [...], "xName": "time", "xUnit": "s",
   "signals": [{"name": "V(/IN)", "unit": "V", "y": [...], "x": [...]?, "aliases": ["IN"]?}, ...]}
Only the signals the script needs are sent (the host reads which, D0503); the
script sees them through V("IN"), I("R1") and S("CH1"), on the request's x grid
(`x`): a signal with its own x is interpolated onto it.

The script's last line is its result (like a notebook cell), or a variable
named `result`. The answer is plain JSON too:
  {"ok": true, "kind": "wave", "y": [...]}                 an array on the grid
  {"ok": true, "kind": "xy", "x": [...], "y": [...]}       its own grid (a spectrum)
  {"ok": true, "kind": "scalar", "value": 0.2357}
  {"ok": false, "error": "line 2: NameError: ...", "line": 2}
plus "stdout" (what it printed, cut short), "notes" (e.g. a complex result shown
as its real part) and "reads" (which signals it used).
"""
import ast
import io
import json
import math
import re
import sys
import traceback
import types

_V_I = re.compile(r"^\s*([VvIi])\s*\((.*)\)\s*$")
MAX_STDOUT = 4000


class ScriptError(Exception):
    pass


def _norm(s):
    return str(s).strip().lstrip("/").lower()


class _Signals:
    def __init__(self, np, req):
        self.np = np
        self.x = np.asarray(req.get("x") or [], dtype=float)
        self.items = req.get("signals") or []
        self.cache = {}
        self.reads = []

    def _keys(self, item):
        """(kind, key) pairs a signal answers to: V("IN") finds "V(/IN)", and its aliases."""
        out = set()
        name = str(item.get("name", ""))
        unit = str(item.get("unit") or "")
        m = _V_I.match(name)
        kind = m.group(1).upper() if m else ("V" if unit == "V" else "I" if unit == "A" else "")
        inner = m.group(2) if m else name
        for k in [inner, name] + list(item.get("aliases") or []):
            out.add((kind, _norm(k)))
            out.add(("", _norm(k)))
        return out

    def find(self, kind, name):
        if not isinstance(name, str) or not name.strip():
            raise ScriptError(f'{kind or "S"}() needs a signal name, like {kind or "V"}("OUT")')
        m = _V_I.match(name)
        if m:
            kind, name = m.group(1).upper(), m.group(2)
        want = (kind, _norm(name))
        hits = [it for it in self.items if want in self._keys(it)]
        if not hits and kind:
            hits = [it for it in self.items if str(it.get("name", "")).strip().lower() == name.strip().lower()]
        if not hits:
            have = ", ".join(str(it.get("name")) for it in self.items[:12]) or "none were sent"
            raise ScriptError(f'No signal {kind}("{name}") here (signals: {have})')
        it = hits[0]
        label = str(it.get("name"))
        if label not in self.cache:
            np = self.np
            y = np.asarray(it.get("y") or [], dtype=float)
            if it.get("x") is not None and len(self.x):
                y = np.interp(self.x, np.asarray(it["x"], dtype=float), y)
            self.cache[label] = y
            self.reads.append(label)
        return self.cache[label].copy()


def _namespace(np, sig, calc):
    ns = {"__name__": "__computed__", "np": np, "numpy": np, "math": math, "x": sig.x.copy()}
    ns["V"] = lambda name: sig.find("V", name)
    ns["I"] = lambda name: sig.find("I", name)
    ns["S"] = lambda name: sig.find("", name)
    try:
        import scipy  # noqa: F401
        import scipy.signal
        ns["scipy"] = scipy
        ns["signal"] = scipy.signal
        ns["hilbert"] = scipy.signal.hilbert
    except ImportError:
        pass
    if calc is not None:
        calc._x = sig.x
        for k in calc.__all__:
            ns[k] = getattr(calc, k)
    return ns


def _split(code):
    """Parse; the last statement is the result when it's an expression."""
    try:
        tree = ast.parse(code, "<computed>", "exec")
    except SyntaxError as e:
        raise ScriptError(f"line {e.lineno}: {e.msg}") from None
    last = None
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last = ast.Expression(tree.body.pop().value)
    return tree, last


def _json_floats(a):
    return [None if not math.isfinite(v) else v for v in a]


def _result(np, value, n, notes):
    if isinstance(value, tuple) and len(value) == 2:
        xs, ys = (np.asarray(value[0]), np.asarray(value[1]))
        if xs.ndim == 1 and ys.ndim == 1 and len(xs) == len(ys) and len(xs) > 0:
            if np.iscomplexobj(ys):
                notes.append("complex result: shown as its magnitude (np.abs); use np.real or np.angle for another part")
                ys = np.abs(ys)
            return {"kind": "xy", "x": _json_floats(xs.astype(float).tolist()), "y": _json_floats(ys.astype(float).tolist())}
    if isinstance(value, (bool, int, float, complex)) or (hasattr(value, "ndim") and getattr(value, "ndim") == 0):
        v = complex(value) if np.iscomplexobj(value) else float(value)
        if isinstance(v, complex):
            notes.append("complex result: shown as its magnitude")
            v = abs(v)
        return {"kind": "scalar", "value": v if math.isfinite(v) else None}
    try:
        arr = np.asarray(value)
    except Exception:
        arr = None
    if arr is None or arr.dtype == object or arr.ndim != 1:
        raise ScriptError(f"The last line must give a number, an array as long as x ({n} points), or (x, y); it gave {type(value).__name__}")
    if np.iscomplexobj(arr):
        notes.append("complex result: shown as its real part; use np.abs or np.angle for another")
        arr = np.real(arr)
    if len(arr) != n:
        raise ScriptError(f"The result has {len(arr)} points but x has {n}; return (x, y) for a result on its own grid")
    return {"kind": "wave", "y": _json_floats(arr.astype(float).tolist())}


def _line_of(e):
    """The script's line an error came from (the innermost frame in the script)."""
    line = None
    for fr in traceback.extract_tb(e.__traceback__):
        if fr.filename == "<computed>":
            line = fr.lineno
    return line


# Pyodide has no fork: one interpreter serves every script, so what a script changes in the shared modules
# (np.sqrt = np.square, a helper replaced) is put back before the next (D0503 review fix 4). Shallow: a module's
# attributes and sys.modules entries; deeper tampering (a function's __code__) lasts until the worker restarts.
_GUARDED = ("numpy", "numpy.fft", "numpy.linalg", "scipy", "scipy.signal", "math", "builtins", "qixi_calc", "qixi_compute", "json", "sys")
_snapshot = None


def guard():
    """Take the snapshot (Pyodide's host calls this once, after loading)."""
    global _snapshot
    snap = {n: (sys.modules[n], dict(vars(sys.modules[n]))) for n in _GUARDED if n in sys.modules}
    if "qixi_compute" in snap:
        snap["qixi_compute"][1].pop("_snapshot", None)  # the snapshot itself isn't put back (it would undo itself)
    _snapshot = snap


def _restore():
    if _snapshot is None:
        return
    for name, (mod, attrs) in _snapshot.items():
        sys.modules[name] = mod
        d = vars(mod)
        for k in [k for k in d if k not in attrs and k != "_snapshot" and not isinstance(d[k], types.ModuleType)]:
            del d[k]
        for k, v in attrs.items():
            if d.get(k, _restore) is not v:
                d[k] = v


def run(req, calc=None):
    """Run one request (a dict); returns the answer (a dict). Never raises."""
    _restore()
    import numpy as np
    out = io.StringIO()
    notes = []
    sig = None
    try:
        code = str(req.get("code") or "")
        if not code.strip():
            raise ScriptError("No code")
        sig = _Signals(np, req)
        ns = _namespace(np, sig, calc)
        tree, last = _split(code)
        old = sys.stdout
        sys.stdout = out
        try:
            exec(compile(tree, "<computed>", "exec"), ns)
            if last is not None:
                value = eval(compile(last, "<computed>", "eval"), ns)
            elif "result" in ns:
                value = ns["result"]
            else:
                raise ScriptError("Nothing to show: end with an expression, or set result = ...")
        finally:
            sys.stdout = old
        ans = _result(np, value, len(sig.x), notes)
        ans["ok"] = True
    except ScriptError as e:
        line = _line_of(e)
        ans = {"ok": False, "error": f"{'line %d: ' % line if line else ''}{e}"}
        if line:
            ans["line"] = line
    except MemoryError:
        ans = {"ok": False, "error": "Out of memory (the computed trace's memory cap)"}
    except Exception as e:  # the script's own error, with its line
        line = _line_of(e)
        ans = {"ok": False, "error": f"{'line %d: ' % line if line else ''}{type(e).__name__}: {e}"}
        if line:
            ans["line"] = line
    s = out.getvalue()
    if s:
        ans["stdout"] = s[:MAX_STDOUT]
    if notes:
        ans["notes"] = notes
    if sig is not None:
        ans["reads"] = sig.reads
    return ans


def versions():
    v = {"python": sys.version.split()[0]}
    try:
        import numpy
        v["numpy"] = numpy.__version__
    except ImportError:
        pass
    try:
        import scipy
        v["scipy"] = scipy.__version__
    except ImportError:
        pass
    return v


def load_calc(path=None, source=None):
    """The helpers (qixi_calc.py) as a module, from a file or its text."""
    mod = types.ModuleType("qixi_calc")
    if source is None:
        with open(path, encoding="utf-8") as f:
            source = f.read()
    exec(compile(source, path or "qixi_calc.py", "exec"), mod.__dict__)
    sys.modules["qixi_calc"] = mod
    return mod


def run_json(line, calc=None):
    """One JSON request line → one JSON answer line (Pyodide calls this)."""
    try:
        req = json.loads(line)
    except Exception as e:
        return json.dumps({"ok": False, "error": f"Bad request: {e}"})
    ans = {"id": req.get("id")}
    if req.get("ping"):
        ans.update({"ok": True, **versions()})
    else:
        ans.update(run(req, calc))
    return json.dumps(ans, allow_nan=False)
