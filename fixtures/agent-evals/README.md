# Agent evals (e12, D0494)

A developer test, not part of using Qixi: does a model answer "help, it doesn't work" and "walk me through it"
questions with **step cards** (`make_steps`, or `show_probe` for one place), with probes on real pins and without
listing the probe places again in the text?

- `turn-on-grid` (batch 29 f3, D0498): Ben's "can you turn on grid for both schematic and layout?", which Claude Code once answered with "I can't". It passes only if `set_preference` is called with the grid on for both views (`calls` with `args`, matched as a subset: a call that only lists the settings doesn't count) and the text doesn't say it can't (`noRefusal`).
- `rc-lowpass-names` (batch 30 e8, D0502): Ben's "draw an RC low-pass". It passes only if the drawing has a circuit and no net joining parts is left with KiCad's automatic name (`expect.namedNets`, scored on the session's netlist after the turn). `recorded/rc-lowpass-unnamed.json` leaves vout unnamed and must fail (its check_cell lists the net as info).
- `cases.json`: the questions, the cell they're asked on (the USB LED of `fixtures/led`), and what each answer must have.
- `recorded/<case>.json`: a recorded reply per case (the model's text and tool calls, per turn). The tests replay
  these against a real session on a copy of `fixtures/led`, so the runner and the scoring are checked without a
  model. `led-text-only.json` is a bad reply (places in the text, no card) that must fail.

Run against a model (it costs; never part of `pnpm check`):

```bash
pnpm zhinu eval claude-opus-5-5 --provider anthropic
pnpm zhinu eval qwen3-coder --provider openai-compatible --base-url http://localhost:11434/v1
pnpm zhinu eval recorded          # the recorded replies, no model
```

Add `--out apps/zhinu/docs/agent-evals.md` to append the dated rows to the results table there.
