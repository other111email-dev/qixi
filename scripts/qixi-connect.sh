#!/bin/sh
# Qixi Connect from a checkout (Qixi Q0271): your own Codex, Claude Code or Antigravity answers your Qixi chat. scripts/qixi-connect.sh --help
exec node "$(dirname -- "$(readlink -f -- "$0")")/../apps/connect/src/main.ts" "$@"
