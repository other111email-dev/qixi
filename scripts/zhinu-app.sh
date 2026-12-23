#!/usr/bin/env bash
# Start the Qixi desktop app (Electron, D0045, Q0051): the Qixi server with Zhinü and Niulang. Builds their pages first if needed.
set -euo pipefail
cd "$(dirname "$0")/.."
export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
. "$NVM_DIR/nvm.sh" >/dev/null
nvm use 24 >/dev/null
if [ ! -f apps/zhinu/web/dist/index.html ] || [ -n "$(find apps/zhinu/web/src packages/*/src -newer apps/zhinu/web/dist/index.html -name '*.ts*' -print -quit)" ]; then
  pnpm --filter @zhinu/web build >/dev/null
fi
# Niulang's pages too: the app is the Qixi server (Q0051), Niulang at /niulang/.
if [ ! -f apps/niulang/dist/index.html ] || [ -n "$(find apps/niulang/src packages/*/src -newer apps/niulang/dist/index.html -name '*.ts*' -print -quit)" ]; then
  pnpm --filter @niulang/app build >/dev/null
fi
# The pre-built programs (Q0053): rebuilt when the source changed since (a few seconds), else the app would run from
# source (node-start.ts falls back to it by itself, slower to start).
node apps/qixi/src/build-node.ts --if-stale --quiet >/dev/null
exec apps/zhinu/desktop/node_modules/.bin/electron apps/zhinu/desktop "$@"
