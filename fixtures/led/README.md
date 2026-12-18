# Dry run 2 fixture: a USB-powered LED (batch 19 item 6, finished in batch 21 item H)

`workspace/` is the throwaway workspace as dry run 2 left it (the engine's `_kb/index` left out: it is made again on
open): J1 a USB-C power receptacle (JLC C456012, shield on GND), R1 1 kΩ 0603 (C21190), D1 red 0603 LED (C2286), ERC
clean; the board routed by the agent (kept, Apply at once), DRC clean in Zhinü and kicad-cli, LVS matching; the JLC
package in `exports/jlc/`, the KiCad export with its rules and kicad-cli's report in `exports/layout/`.
`transcript.md` has every tool call and answer; `gerbers.png` is a render of the package's Gerbers. See
`docs/dry-run-2.md`.

Re-run against it: start a server on a copy (`ZHINU_KB=<a copy of workspace/> ZHINU_CONFIG_DIR=$(mktemp -d)
pnpm --filter @zhinu/web dev --port 5328`), then `node packages/mcp/src/dry-run.ts --url ws://localhost:5328/rpc
--log <file> < calls.json`.
