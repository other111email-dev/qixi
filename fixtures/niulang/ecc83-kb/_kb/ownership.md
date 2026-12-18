---
id: kb-ownership
kind: ownership
# warn: writes go through and problems are reported. block: writes with problems are refused.
# An experiment (Zhinü D0108 §6); decide from `zhinu kb metrics` after real use.
mode: warn
rules:
  - kinds: [cell, item]
    home: ["projects/*/*/README.md", "libraries/*/*/README.md"]
    owner: whoever owns the cell
  - kinds: [mechanical-body, named-ref, assembly, mate, clash-settings, exploded-view]
    home: ["projects/**/views/3d/**", "libraries/**/views/3d/**", "projects/**/views/assembly/**", "libraries/**/views/assembly/**", "projects/**/views/layout/derived/**", "libraries/**/views/layout/derived/**"]
    owner: mechanical engineering
  - kinds: [interface]
    home: ["projects/**/knowledge/knowledge.jsonl", "libraries/**/knowledge/knowledge.jsonl"]
    owner: mechanical and electronics together
  - kinds: [intent, decision]
    home: ["projects/**/knowledge/**", "libraries/**/knowledge/**"]
    owner: whoever designs the item (the person's words, Niulang D0099)
  - kinds: [project]
    home: ["projects/*/README.md"]
    owner: whoever owns the project
  - kinds: [cell]
    home: ["projects/*/*/README.md", "libraries/*/*/README.md"]
    owner: whoever owns the cell
  - kinds: [fact, expected, role, behaviour, failure, equation, group, sim-result, fault, kept, kept-snapshot]
    home: ["projects/**/knowledge/**", "libraries/**/knowledge/**"]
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
    home: ["projects/**/released/**", "projects/**/views/datasheet/**", "libraries/**/views/datasheet/**"]
    owner: product management
  - kinds: [drawing]
    home: ["projects/**/views/drawing/**", "libraries/**/views/drawing/**"]
    owner: mechanical engineering
---
# Ownership: one home per kind of information

Each kind of information is written once, in its home (the table above), and linked from
everywhere else. The engine checks this on every write through it and on every `zhinu kb check`.

Write here why each home is where it is, and the edge cases (e.g. "calibration notes go with the
instrument, not the measurement, because …"), so agents and people can apply the rules with judgment.

A cell in a library has the same folders as a cell in a project, so each home under `projects/` has its
twin under `libraries/` (Qixi Q0027). Units and their records stay with project cells.
