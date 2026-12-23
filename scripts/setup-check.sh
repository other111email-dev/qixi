#!/usr/bin/env bash
# pnpm setup:check: Qixi Setup's smoke test (Qixi Q0049, like `pnpm desktop:check`). Opens Setup's window hidden on a
# fake home (HOME, XDG_*, LOCALAPPDATA, APPDATA in one temp folder, removed afterwards), with a small fake payload, checks
# the page is up and, with --shots <dir>, screenshots each page light and dark there. Never touches the real home.
# --flow also clicks through "Is there a newer Qixi?" (a stand-in for GitHub on this machine, batch 43 a3), Install,
# Connect your AI (Claude Code, a fake ~/.claude.json) and Uninstall, then checks the files: the entry added with a backup kept, the app gone, the designs folder kept.
#   scripts/setup-check.sh [--shots <dir>] [--pages connect,install,extras,uninstall] [--flow] [--fresh]
#   --fresh: a new person's home, with no designs yet (the Install page then offers Documents/Qixi)
set -euo pipefail
cd "$(dirname "$0")/.."
shots="" pages="connect,install,extras,uninstall" flow=0 fresh=0
while [ $# -gt 0 ]; do
  case "$1" in
    --shots) shots=$(realpath -m "$2"); shift 2 ;;
    --pages) pages="$2"; shift 2 ;;
    --flow) flow=1; shift ;;
    --fresh) fresh=1; shift ;;
    *) echo "setup-check: unknown option $1" >&2; exit 2 ;;
  esac
done
export NVM_DIR="$HOME/.nvm"
# shellcheck disable=SC1091
case "$(node --version 2>/dev/null)" in   # nvm only when Node 24 isn't on PATH already (batch 40 g2)
  v24.*) ;;
  *) . "$NVM_DIR/nvm.sh" >/dev/null; nvm use 24 >/dev/null ;;
esac
tmp=$(mktemp -d "${TMPDIR:-/tmp}/zhinu-setup-check-XXXXXX")
gh_pid=""
trap '[ -n "$gh_pid" ] && kill "$gh_pid" 2>/dev/null; rm -rf "$tmp"' EXIT
home="$tmp/home"
mkdir -p "$home/Documents" "$tmp/payload/app"
[ "$fresh" = 1 ] || { mkdir -p "$home/Documents/Qixi/_kb"; echo '{"kbSchemaVersion": 21}' > "$home/Documents/Qixi/_kb/kb.json"; }
[ "$flow" = 1 ] && echo '{"numStartups": 1}' > "$home/.claude.json"
printf '#!/bin/sh\necho Qixi\n' > "$tmp/payload/app/qixi"
chmod +x "$tmp/payload/app/qixi"
cat > "$tmp/payload/qixi-payload.json" <<JSON
{ "payloadSchemaVersion": 1, "product": "Qixi", "version": "0.1.0-check", "kbSchemaVersion": 21, "platform": "linux", "arch": "x64", "app": "app", "executable": "qixi" }
JSON
# GitHub's stand-in: the real one is never asked. Without --flow nothing asks at all; the address then leads nowhere.
github="http://127.0.0.1:9"
if [ "$flow" = 1 ]; then
  node -e '
    const s = require("http").createServer((q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify([{ tag_name: "v9.0.0", draft: false, prerelease: false, published_at: "2027-01-05T00:00:00Z" }])); });
    s.listen(0, "127.0.0.1", () => require("fs").writeFileSync(process.argv[1], String(s.address().port)));
  ' "$tmp/github-port" &
  gh_pid=$!
  for _ in $(seq 50); do [ -s "$tmp/github-port" ] && break; sleep 0.1; done
  github="http://127.0.0.1:$(cat "$tmp/github-port")"
fi
HOME="$home" XDG_CONFIG_HOME="$home/.config" XDG_DATA_HOME="$home/.local/share" XDG_STATE_HOME="$home/.local/state" XDG_CACHE_HOME="$home/.cache" \
LOCALAPPDATA="$home/AppData/Local" APPDATA="$home/AppData/Roaming" ZHINU_KB="" ZHINU_CONFIG_DIR="" \
QIXI_GITHUB_API="$github" QIXI_SETUP_SMOKE=1 QIXI_SETUP_SMOKE_FLOW="$flow" QIXI_SETUP_PAYLOAD="$tmp/payload" QIXI_SETUP_SHOTS="$shots" QIXI_SETUP_SHOT_PAGES="$pages" \
  apps/setup/node_modules/.bin/electron apps/setup
# The MCP face as an AI app starts it: the same program with --mcp, on the same fake home.
HOME="$home" XDG_CONFIG_HOME="$home/.config" XDG_DATA_HOME="$home/.local/share" XDG_STATE_HOME="$home/.local/state" XDG_CACHE_HOME="$home/.cache" \
LOCALAPPDATA="$home/AppData/Local" APPDATA="$home/AppData/Roaming" ZHINU_KB="" ZHINU_CONFIG_DIR="" QIXI_SETUP_PAYLOAD="$tmp/payload" \
  node --no-warnings apps/setup/src/mcp-probe.ts "$PWD/apps/setup/node_modules/.bin/electron" "$PWD/apps/setup" --mcp
if [ "$flow" = 1 ]; then
  node -e '
    const fs = require("fs"), [home] = process.argv.slice(1);
    const c = JSON.parse(fs.readFileSync(home + "/.claude.json", "utf8"));
    const fail = (m) => { console.error("setup-check: " + m); process.exit(1); };
    if (c.numStartups !== 1 || !c.mcpServers?.qixi?.args?.includes("--mcp")) fail("~/.claude.json lacks the qixi entry or lost its own keys");
    if (!fs.readdirSync(home + "/.config/qixi-setup/backups/claude-code").length) fail("no backup of ~/.claude.json");
    if (fs.existsSync(home + "/.local/opt/qixi/app")) fail("the app is still there after uninstall");
    const kept = JSON.parse(fs.readFileSync(home + "/.config/zhinu/kb.json", "utf8")).path;
    if (kept !== home + "/Documents/Qixi") fail("the designs folder kept is " + kept);
    if (!fs.existsSync(home + "/Documents/Qixi'"$([ "$fresh" = 1 ] || echo /_kb/kb.json)"'")) fail("the designs folder was touched");
    console.log("setup-check: files ok (entry added, backup kept, app removed, designs kept)");
  ' "$home"
fi
