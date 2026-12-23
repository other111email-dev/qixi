#!/usr/bin/env bash
# Opens 牛郎 Niulang from the desktop app menu (development build): at /niulang/ on the Qixi server (Zhinü
# D0251), the same process and workspace as Zhinü. Starts it if it isn't running, then opens the browser.
#   niulang-desktop.sh [start|restart|status]   as scripts/qixi-server.sh
#   niulang-desktop.sh stop                      stops the Qixi server (Zhinü too: it is one server), and Niulang's own server of earlier versions on 5183
# NIULANG_NO_BROWSER=1 doesn't open the browser. Built pages by default; QIXI_DEV=1 for Vite's dev mode (qixi-server.sh).
#
# Niulang's knowledge base is the shared one (~/Desktop/Qixi, Q0004). The demo one of batches 8–10 ("~/Desktop/Niulang
# Designs/ecc83-kb", in ~/Desktop/Qixi_backup/ after scripts/tidy-desktop.sh) is brought over by
# `pnpm niulang merge-into-workspace` (copies, never deletes; D0253), only when you run it; the hint below shows
# only while it is still on the Desktop.
set -u
HERE="$(dirname "$(readlink -f "$0")")"
OLD_KB="$HOME/Desktop/Niulang Designs/ecc83-kb"
QIXI_OPEN=/niulang/ "$HERE/qixi-server.sh" "$@"
code=$?
if [ "${1:-start}" != stop ] && [ -d "$OLD_KB" ]; then
  echo "Niulang: the demo knowledge base of earlier versions is still at $OLD_KB. To bring it into the shared workspace (copies; nothing is deleted):"
  echo "  cd $(dirname "$HERE") && pnpm niulang merge-into-workspace \"$OLD_KB\" --dry-run   # see what it would do, then without --dry-run"
fi
exit $code
