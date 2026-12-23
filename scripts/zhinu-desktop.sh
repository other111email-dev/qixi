#!/usr/bin/env bash
# Opens Zhinü from the desktop app menu (development build): on the Qixi server (Zhinü D0251), which serves
# Zhinü and Niulang from one process over one workspace. Starts it if it isn't running, then opens the browser.
#   zhinu-desktop.sh [start|stop|restart|status]   as scripts/qixi-server.sh (stop stops Niulang too: it is one server)
# ZHINU_PORT=5391 picks another port (default 5173); ZHINU_NO_BROWSER=1 doesn't open the browser.
# Built pages by default, rebuilt on start/restart when the source is newer; QIXI_DEV=1 for Vite's dev mode (qixi-server.sh).
exec env QIXI_OPEN=/ "$(dirname "$(readlink -f "$0")")/qixi-server.sh" "$@"
