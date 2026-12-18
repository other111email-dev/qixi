"""
Thin helpers for computed traces (Zhinü D0503, batch 30 e9).

Computed traces are plain Python with numpy and scipy: the libraries' own
functions do the work (np.gradient, scipy.signal.hilbert, scipy.signal.welch,
np.sqrt(np.mean(v**2)), ...). This file adds only the few names engineers
expect from a waveform calculator, written in plain Python so anyone can read
what they do. Every function takes arrays on the plot's x grid (`x` in the
script: time or frequency) and returns an array on the same grid, a number,
or an (x, y) pair for a result on its own grid (a spectrum).

The Python -> LaTeX printer (packages/core/src/py-latex.ts) knows these names;
a helper it doesn't know is shown as code, never guessed.
"""
import numpy as np

# numpy 2 renamed trapz to trapezoid; both work here.
_trapezoid = getattr(np, "trapezoid", None) or getattr(np, "trapz")

# The x grid of the script being run (set by qixi_compute before each run).
_x = np.zeros(0)


def _grid(x=None):
    return _x if x is None else np.asarray(x, dtype=float)


def rms(v):
    """Root mean square over the whole trace, weighted by time (uneven SPICE steps count by their length)."""
    v = np.asarray(v, dtype=float)
    x = _grid()
    if len(x) == len(v) and len(v) > 1 and x[-1] > x[0]:
        return float(np.sqrt(_trapezoid(v * v, x) / (x[-1] - x[0])))
    return float(np.sqrt(np.mean(v * v)))


def average(v):
    """Mean over the whole trace, weighted by time."""
    v = np.asarray(v, dtype=float)
    x = _grid()
    if len(x) == len(v) and len(v) > 1 and x[-1] > x[0]:
        return float(_trapezoid(v, x) / (x[-1] - x[0]))
    return float(np.mean(v))


def deriv(v):
    """d/dx: the slope at every point (np.gradient against the plot's x)."""
    return np.gradient(np.asarray(v, dtype=float), _grid())


def integ(v):
    """The running integral from the first point (trapezoids against the plot's x)."""
    v = np.asarray(v, dtype=float)
    x = _grid()
    out = np.zeros_like(v)
    out[1:] = np.cumsum((v[1:] + v[:-1]) * np.diff(x) / 2)
    return out


def crossings(v, level=0.0, edge="either"):
    """Every x where v crosses `level` ("rising", "falling" or "either"), interpolated between points."""
    v = np.asarray(v, dtype=float) - level
    x = _grid()
    s = np.signbit(v)
    idx = np.nonzero(s[:-1] != s[1:])[0]
    if edge == "rising":
        idx = idx[v[idx] < 0]
    elif edge == "falling":
        idx = idx[v[idx] >= 0]
    a, b = v[idx], v[idx + 1]
    return x[idx] + (x[idx + 1] - x[idx]) * (-a / np.where(b - a == 0, 1, b - a))


def cross(v, level=0.0, edge="either", n=1):
    """The x of the n-th crossing of `level` (1 = first); NaN if there isn't one."""
    c = crossings(v, level, edge)
    return float(c[n - 1]) if len(c) >= n else float("nan")


def frequency(v):
    """Frequency from the average period between rising crossings of the trace's mean."""
    c = crossings(v, average(v), "rising")
    return float((len(c) - 1) / (c[-1] - c[0])) if len(c) > 1 else float("nan")


def risetime(v, low=0.1, high=0.9):
    """Time from `low` to `high` of the swing (0.1 and 0.9: 10 % to 90 %) on the first rising edge."""
    v = np.asarray(v, dtype=float)
    lo, hi = np.min(v), np.max(v)
    a = cross(v, lo + low * (hi - lo), "rising")
    b = crossings(v, lo + high * (hi - lo), "rising")
    b = b[b >= a] if not np.isnan(a) else b[:0]
    return float(b[0] - a) if len(b) else float("nan")


def falltime(v, high=0.9, low=0.1):
    """Time from `high` to `low` of the swing on the first falling edge."""
    v = np.asarray(v, dtype=float)
    lo, hi = np.min(v), np.max(v)
    a = cross(v, lo + high * (hi - lo), "falling")
    b = crossings(v, lo + low * (hi - lo), "falling")
    b = b[b >= a] if not np.isnan(a) else b[:0]
    return float(b[0] - a) if len(b) else float("nan")


def resample(v, n=None):
    """v on an even grid over the same x range (SPICE time steps are uneven): returns (x, y)."""
    x = _grid()
    n = n or len(x)
    xe = np.linspace(x[0], x[-1], n)
    return xe, np.interp(xe, x, np.asarray(v, dtype=float))


def thd(v, harmonics=10):
    """Total harmonic distortion in percent, from the strongest frequency and its harmonics (Hann window)."""
    xe, ye = resample(v)
    ye = ye - np.mean(ye)
    spec = np.abs(np.fft.rfft(ye * np.hanning(len(ye))))
    f0 = int(np.argmax(spec[1:]) + 1)
    def peak(k):
        i = k * f0
        return np.max(spec[max(i - 1, 0):i + 2]) if i < len(spec) else 0.0
    h = np.sqrt(sum(peak(k) ** 2 for k in range(2, harmonics + 1)))
    return float(100 * h / peak(1))


def psd(v, nperseg=None):
    """Power spectral density (scipy.signal.welch, Hann window) on an even grid: returns (frequency, V²/Hz)."""
    from scipy.signal import welch
    xe, ye = resample(v)
    fs = (len(xe) - 1) / (xe[-1] - xe[0])
    return welch(ye, fs=fs, window="hann", nperseg=nperseg or min(len(ye), 1024))


def shift(v, degrees):
    """Every frequency of v shifted later by `degrees` (Hilbert transform: 90 gives sin from cos)."""
    from scipy.signal import hilbert
    v = np.asarray(v, dtype=float)
    r = np.radians(degrees)
    return v * np.cos(r) + np.imag(hilbert(v)) * np.sin(r)


__all__ = ["rms", "average", "deriv", "integ", "crossings", "cross", "frequency", "risetime", "falltime", "resample", "thd", "psd", "shift"]
