#!/usr/bin/env bash
# Start the Zhinü desktop app (Electron, D0045). Builds the web app first if needed.
set -euo pipefail
cd "$(dirname "$0")/.."
export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
. "$NVM_DIR/nvm.sh" >/dev/null
nvm use 24 >/dev/null
if [ ! -f apps/zhinu/web/dist/index.html ] || [ -n "$(find apps/zhinu/web/src packages/*/src -newer apps/zhinu/web/dist/index.html -name '*.ts*' -print -quit)" ]; then
  pnpm --filter @zhinu/web build >/dev/null
fi
exec apps/zhinu/desktop/node_modules/.bin/electron apps/zhinu/desktop "$@"
