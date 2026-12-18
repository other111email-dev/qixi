"""
Run an ngspice deck with the ngspice *shared library* (libngspice), for
computers that have the library (e.g. KiCad installs one) but not the ngspice
program (D0098). Uses only the Python standard library (ctypes).

    python3 -I ngspice-shared.py <library> version
    python3 -I ngspice-shared.py <library> run <deck.cir> [<code-model input folder>]

The deck's .control section does the work (analyses, `write` of an ASCII
raw file), exactly as `ngspice -b deck.cir` would; ngspice's messages are
printed to stdout. The API (ngSpice_Init, ngSpice_Command and the callback
signatures) is ngspice's documented sharedspice.h interface (ngspice manual,
chapter "ngspice as shared library").

Part of Zhinü; written by claude-opus-5-5 for Ben.
"""
import ctypes
import os
import sys


def main() -> int:
    if len(sys.argv) < 3:
        print("usage: ngspice-shared.py <library> version|run [deck]", file=sys.stderr)
        return 2
    lib = ctypes.CDLL(sys.argv[1])
    cb = ctypes.CFUNCTYPE
    send_char = cb(ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_void_p)
    send_stat = cb(ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_void_p)
    exit_cb = cb(ctypes.c_int, ctypes.c_int, ctypes.c_bool, ctypes.c_bool, ctypes.c_int, ctypes.c_void_p)

    def on_char(text, _ident, _user):
        line = text.decode("utf-8", errors="replace")
        # ngspice prefixes each line with "stdout " or "stderr ".
        for prefix in ("stdout ", "stderr "):
            if line.startswith(prefix):
                line = line[len(prefix):]
        print(line, flush=True)
        return 0

    keep = [send_char(on_char), send_stat(lambda *_: 0), exit_cb(lambda *_: 0)]
    lib.ngSpice_Init(keep[0], keep[1], keep[2], None, None, None, None)
    if sys.argv[2] == "version":
        lib.ngSpice_Command(b"version -s")
        return 0
    if sys.argv[2] == "run" and len(sys.argv) > 3:
        # ngspice's `source` splits its argument at spaces (quotes are kept as
        # part of the name) and treats several words as several files to join
        # in a temp file, so a deck in a folder with a space ("Zhinu Designs", the
        # knowledge base's name before Q0004) failed with
        # "<tmp>/sp<pid>: No such file or directory". Run it by its plain name
        # from its own folder instead.
        folder, name = os.path.split(os.path.abspath(sys.argv[3]))
        if any(c.isspace() for c in name):
            print("Error: the deck's file name has a space in it: " + name, flush=True)
            return 1
        os.chdir(folder)
        if len(sys.argv) > 4 and hasattr(lib, "ngCM_Input_Path") and hasattr(lib, "ngSpice_Circ"):
            return run_with_cm_path(lib, name, sys.argv[4])
        return 0 if lib.ngSpice_Command(("source " + name).encode()) == 0 else 1
    return 2


def run_with_cm_path(lib, name, cm_path):
    """
    XSPICE code models (d_state, d_source, filesource) read their files from ngspice's code-model input path, which
    KiCad sets to the project folder before loading the circuit from memory (eeschema/sim/ngspice.cpp
    NGSPICE::Attach: setCodemodelsInputPath, then LoadNetlist with ngSpice_Circ). `source` would set it back to the
    deck's own folder (seen with ngspice-43, 2026-12-11), so here the circuit goes in with ngSpice_Circ, the path is
    set, and the deck's .control lines (Zhinü's own: plain commands, no script) run one by one (D0510).
    """
    with open(name, encoding="utf-8", errors="replace") as f:
        lines = f.read().replace("\r", "").split("\n")
    circuit, control, inside = [], [], False
    for line in lines:
        low = line.strip().lower()
        if low.startswith(".control"):
            inside = True
            continue
        if low.startswith(".endc"):
            inside = False
            continue
        (control if inside else circuit).append(line)
    lib.ngCM_Input_Path.argtypes = [ctypes.c_char_p]
    lib.ngCM_Input_Path(cm_path.rstrip("/\\").encode() + os.sep.encode())
    arr = (ctypes.c_char_p * (len(circuit) + 1))(*[l.encode() for l in circuit], None)
    if lib.ngSpice_Circ(arr) != 0:
        return 1
    # As with `source`, a failing command is reported by ngspice's own messages; the caller reads the results.
    for c in control:
        if c.strip() and not c.strip().startswith("*"):
            lib.ngSpice_Command(c.strip().encode())
    return 0


if __name__ == "__main__":
    sys.exit(main())
