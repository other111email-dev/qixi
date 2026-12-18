---
id: kb-ownership
kind: ownership
# warn: writes go through and problems are reported. block: writes with problems are refused.
# An experiment (Zhinü D0108 §6); decide from `zhinu kb metrics` after real use.
mode: warn
rules:
  - kinds: [project]
    home: ["projects/*/README.md"]
    owner: whoever owns the project
  - kinds: [cell]
    home: ["projects/*/*/README.md", "libraries/*/*/README.md"]
    owner: whoever owns the cell
  - kinds: [fact, expected, role, behaviour, failure, equation, group, sim-result, fault, kept, kept-snapshot]
    home: ["projects/**/knowledge/**"]
    owner: design engineering
  - kinds: [unit]
    home: ["projects/*/*/production/units/*/record.md"]
    owner: production
  - kinds: [rework, repair, diagnosis, bring-up-result]
    home: ["projects/*/*/production/units/**"]
    owner: whoever worked on the unit
  - kinds: [capture, reading]
    home: ["projects/*/*/production/units/**", "lab/captures/**", "lab/readings.jsonl"]
    owner: whoever measured (on a unit when there is one)
  - kinds: [instrument]
    home: ["lab/instruments/*"]
    owner: lab
  - kinds: [datasheet, manual]
    home: ["projects/**/released/**"]
    owner: product management
---
# Ownership: one home per kind of information

Each kind of information is written once, in its home (the table above), and linked from
everywhere else. The engine checks this on every write through it and on every `zhinu kb check`.

Write here why each home is where it is, and the edge cases (e.g. "calibration notes go with the
instrument, not the measurement, because …"), so agents and people can apply the rules with judgment.
