# KiCad's own scripting (pcbnew's Python module), batch 41 b1: load boards one after another in one process and
# time each load. Prints one JSON line: [import ms, then one ms per board]. Run by scripts/bench/lib/native.mjs with
# a throwaway KICAD_CONFIG_HOME.
import json
import sys
import time

t = time.perf_counter()
import pcbnew  # noqa: E402

out = [round((time.perf_counter() - t) * 1000)]
keep = []
for path in sys.argv[1:]:
    t = time.perf_counter()
    b = pcbnew.LoadBoard(path)
    # Touch what a view needs before it draws: every footprint and track is in memory once this returns.
    n = len(b.GetFootprints()) + len(b.GetTracks())
    out.append(round((time.perf_counter() - t) * 1000))
    keep.append((b, n))
print(json.dumps(out))
