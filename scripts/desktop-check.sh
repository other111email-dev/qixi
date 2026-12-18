#!/usr/bin/env bash
# pnpm desktop:check: the desktop app's smoke test (ZHINU_SMOKE=1, apps/zhinu/desktop/main.mjs) over a throwaway
# knowledge base and settings folder, both in one temp folder that is removed when the run ends, pass or fail
# (batch 29 c2: the bare `mktemp -d` twice left two folders per run).
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "${TMPDIR:-/tmp}/zhinu-desktop-check-XXXXXX")
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/kb" "$tmp/config" "$tmp/electron"
# Not exec: the trap must run after the app quits.
# Electron's own folder in the temp folder too (QIXI_USER_DATA): its single-instance lock is the run's own, so the
# second-launch check works and never meets the person's Qixi (Q0051). Port: QIXI_PORT (default any free port, so
# the check never takes 5173 from a Qixi server that is restarting).
QIXI_USER_DATA="$tmp/electron" QIXI_PORT="${QIXI_PORT:-0}" ZHINU_SMOKE=1 ZHINU_KB="$tmp/kb" ZHINU_CONFIG_DIR="$tmp/config" scripts/zhinu-app.sh "$@"
