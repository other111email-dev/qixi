"""
The warm worker for computed traces in the person's own Python (Zhinü D0503).

Started by packages/server/src/python/worker.ts, usually inside an OS sandbox
(bubblewrap on Linux: no network, a read-only view of the system, the home
folder hidden; sandbox-exec on macOS). It reads one JSON request per line on
stdin and answers one JSON line on stdout (qixi_compute.py). It stays running
while a Plot window is open, so a recompute doesn't pay Python's start-up.

Each script runs in a child forked for it (D0503 review fix 4) after numpy and
scipy are loaded, so start-up is paid once but nothing a script does lasts:
patching numpy, a helper or a thread it starts ends with the child. The child
gets /dev/null for stdin and stdout (it can't read the next request or speak
for the worker), answers on a pipe of its own, and is killed at the time limit
(`timeoutMs` in the request; the host's kill of the whole worker is the
backstop) and by RLIMIT_CPU.

Inside the child, as a second layer:
- a memory cap (RLIMIT_AS, --mem MB, set for the worker and inherited);
- an audit hook (PEP 578) that refuses network, new processes, writing or
  deleting files, ctypes, and reading files outside Python's own folders. It
  is not a security boundary (a script can switch it off): only bubblewrap and
  sandbox-exec count as containing an agent's script (runner.ts).

Usage: python -I -u worker.py --mem 1536 --dir <this folder> [--no-audit]
"""
import os
import sys


def _arg(name, default=None):
    if name in sys.argv:
        i = sys.argv.index(name)
        return sys.argv[i + 1] if i + 1 < len(sys.argv) else default
    return default


HERE = _arg("--dir") or os.path.dirname(os.path.abspath(__file__))
MEM_MB = int(_arg("--mem", "1536"))

# One thread for BLAS: a computed trace is small, and threads multiply memory and CPU.
for k in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[k] = "1"

try:
    import resource
    cap = MEM_MB * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_AS, (cap, cap))
except Exception:  # Windows has no resource module; macOS may refuse RLIMIT_AS
    pass

sys.path.insert(0, HERE)
import qixi_compute  # noqa: E402

calc = None
try:
    import numpy  # noqa: F401
    calc = qixi_compute.load_calc(os.path.join(HERE, "qixi_calc.py"))
    try:
        import scipy.signal  # noqa: F401  (loaded now, so the first script is quick)
    except ImportError:
        pass
except ImportError:
    pass  # no numpy: every request answers so (ping says which libraries there are)


def _allowed_roots():
    roots = set()
    for p in [sys.prefix, sys.base_prefix, sys.exec_prefix, HERE] + list(sys.path):
        if p and os.path.isabs(p):
            roots.add(os.path.realpath(p))
    for p in ("/usr/lib", "/usr/lib64", "/usr/share/zoneinfo", "/lib", "/lib64", "/etc/ld.so.cache", "/dev/null", "/dev/urandom", "/proc/self", "/sys/devices/system/cpu", "/System/Library", "/Library/Frameworks"):
        roots.add(p)
    return tuple(sorted(roots))


def _install_audit():
    roots = _allowed_roots()
    write_flags = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
    refused_prefixes = ("socket.", "subprocess.", "_posixsubprocess.", "os.exec", "os.spawn", "os.posix_spawn", "os.fork", "os.forkpty", "os.kill", "os.system", "os.startfile", "ctypes.", "winreg.", "pty.", "shutil.", "urllib.", "http.", "ftplib.", "smtplib.", "webbrowser.", "sqlite3.connect")
    refused = {"os.remove", "os.rename", "os.rmdir", "os.mkdir", "os.chmod", "os.chown", "os.link", "os.symlink", "os.truncate", "os.putenv", "os.unsetenv", "os.chdir", "os.utime", "os.removexattr", "os.setxattr"}

    def hook(event, args):
        if event == "open":
            path, mode, flags = (list(args) + [None, None, None])[:3]
            if isinstance(path, int):
                return
            writing = (isinstance(mode, str) and any(c in mode for c in "wax+")) or (isinstance(flags, int) and flags & write_flags)
            if writing:
                raise PermissionError("Computed traces can't write files")
            p = os.path.realpath(os.fsdecode(path)) if isinstance(path, (str, bytes)) else ""
            if p and not any(p == r or p.startswith(r.rstrip("/") + "/") for r in roots):
                raise PermissionError(f"Computed traces can't read files ({p})")
        elif event in refused or event.startswith(refused_prefixes):
            raise PermissionError(f"Computed traces can't do that ({event})")
        elif event == "import" and args and str(args[0]).split(".")[0] in ("ctypes", "_ctypes", "socket", "_socket", "subprocess", "_posixsubprocess", "multiprocessing", "ssl", "_ssl"):
            raise PermissionError(f"Computed traces can't import {args[0]}")

    sys.addaudithook(hook)


# Answer on a private copy of stdout; fd 1 itself becomes /dev/null, so nothing written there reaches the host.
_out = os.fdopen(os.dup(1), "w", encoding="utf-8")
_null = os.open(os.devnull, os.O_RDWR)
os.dup2(_null, 1)
AUDIT = "--no-audit" not in sys.argv

import json  # noqa: E402
import select  # noqa: E402
import signal  # noqa: E402
import time  # noqa: E402


def _child(line, w, limit_s):
    """In the forked child: cut off from the worker's pipes, limited, then run and answer on w."""
    try:
        os.dup2(_null, 0)
        try:
            _out.close()
        except Exception:
            pass
        try:
            import resource
            cpu = int(limit_s) + 1
            resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu + 1))
        except Exception:
            pass
        if AUDIT:
            # Process-making modules already loaded (subprocess comes with some libraries) are dropped, so importing
            # them goes through the hook's import check.
            for m in ("_posixsubprocess", "subprocess", "multiprocessing", "ctypes", "_ctypes", "socket", "_socket"):
                sys.modules.pop(m, None)
            _install_audit()
        data = qixi_compute.run_json(line, calc).encode("utf-8")
        while data:
            n = os.write(w, data)
            data = data[n:]
    finally:
        os._exit(0)


def _run(line):
    try:
        req = json.loads(line)
    except Exception as e:
        return json.dumps({"ok": False, "error": f"Bad request: {e}"})
    rid = req.get("id")
    if req.get("ping"):
        return json.dumps({"id": rid, "ok": True, **qixi_compute.versions()})
    if calc is None:
        return json.dumps({"id": rid, "ok": False, "error": "numpy isn't installed in this Python", "missing": ["numpy"]})
    limit_s = max(0.5, float(req.get("timeoutMs") or 20000) / 1000)
    r, w = os.pipe()
    pid = os.fork()
    if pid == 0:
        os.close(r)
        _child(line, w, limit_s)
    os.close(w)
    chunks, deadline, timed_out = [], time.monotonic() + limit_s, False
    while True:
        left = deadline - time.monotonic()
        if left <= 0:
            timed_out = True
            break
        ready, _, _ = select.select([r], [], [], left)
        if not ready:
            continue
        b = os.read(r, 1 << 20)
        if not b:
            break
        chunks.append(b)
    os.close(r)
    try:
        os.kill(pid, signal.SIGKILL)  # done or not, the child and anything it left behind go now
    except ProcessLookupError:
        pass
    _, status = os.waitpid(pid, 0)
    if timed_out:
        return json.dumps({"id": rid, "ok": False, "error": f"Stopped after {round(limit_s)} s (the time limit for a script)", "timeout": True})
    text = b"".join(chunks).decode("utf-8", "replace").strip()
    try:
        ans = json.loads(text)
        ans["id"] = rid  # the request's id, whatever the child wrote
        return json.dumps(ans)
    except Exception:
        sig = os.WTERMSIG(status) if os.WIFSIGNALED(status) else None
        why = {signal.SIGXCPU: "the CPU limit", signal.SIGKILL: "killed (out of memory?)", signal.SIGSEGV: "a crash"}.get(sig, f"exit {os.WEXITSTATUS(status) if os.WIFEXITED(status) else sig}")
        return json.dumps({"id": rid, "ok": False, "error": f"The script's process stopped without an answer ({why})"})


def main():
    for line in sys.stdin:
        if not line.strip():
            continue
        _out.write(_run(line) + "\n")
        _out.flush()


main()
