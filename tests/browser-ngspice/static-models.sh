#!/usr/bin/env bash
# Puts ngspice's code models into the program itself (Q0096): <ngspice source folder>, not built yet.
set -euo pipefail
src=${1:?ngspice source folder}; here=$(cd "$(dirname "$0")" && pwd)
dev="$src/src/spicelib/devices/dev.c"
grep -q qixi_builtin_models "$dev" && { echo "already patched"; exit 0; }
cp "$here/builtin-models.c" "$src/src/spicelib/devices/builtin-models.c"
# At the start of load_opus.
python3 -I - "$dev" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
a = "    lib = dlopen(name, RTLD_NOW);\n"
assert s.count(a) == 1, "load_opus isn't what it was in ngspice 47"
s = s.replace(a, '    if (strcmp(name, "builtin") == 0)\n        return qixi_builtin_models();\n\n' + a)
b = "int load_opus(const char *name)\n{"
assert s.count(b) == 1, "load_opus isn't what it was in ngspice 47"
s = s.replace(b, "static int qixi_builtin_models(void);\n" + b)
s = s.replace("/* end of function load_opus */\n", '/* end of function load_opus */\n#include "builtin-models.c"\n')
assert '#include "builtin-models.c"' in s
open(p, "w").write(s)
# Three helpers of the models are at the end of dlmain.c, whose rest is only for plug-ins.
p = sys.argv[1].split("/src/spicelib/")[0]
s = open(p + "/src/xspice/icm/dlmain.c").read()
assert s.count("#define DFLT_BUF_SIZE") == 1, "dlmain.c isn't what it was in ngspice 47"
s = s[s.index("#define DFLT_BUF_SIZE"):]
assert "coreitf" not in s and all(f in s for f in ("fopen_with_path(", "cm_message_printf(", "cm_is_inertial("))
open(p + "/src/spicelib/devices/builtin-helpers.c", "w").write(s)
# They start a program (d_process) or load a library (d_cosim); neither is there in a browser.
p = sys.argv[1].split("/src/spicelib/")[0] + "/src/xspice/icm/digital/modpath.lst"
s = open(p).read().split("\n")
kept = [l for l in s if l.strip() not in ("d_process", "d_cosim")]
assert len(kept) == len(s) - 2, "modpath.lst isn't what it was in ngspice 47"
open(p, "w").write("\n".join(kept))
PY
echo "code models go into the program"
