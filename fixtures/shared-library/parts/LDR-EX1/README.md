---
id: shared-ldr-ex1
kind: cell
schemaVersion: 3
title: LDR-EX1
library: shared
name: LDR-EX1
partKind: resistor
role: family
implements:
  - library: generic
    cell: R
keywords:
  - LDR
  - photoresistor
  - made-up sample
categories:
  - sensor
sourcing:
  manufacturer: Example Optics (made up)
  alternates: []
  distributors: {}
proposal:
  status: proposed
  by: claude-opus-5-6
  at: 2027-01-01T12:00:00.000Z
  via: tools/make-sample.mjs
  checks:
    - ok: true
      message: "part LDR-EX1B: a point"
  why: "A made-up part for the tests"
revision: 4
revisions:
  - revision: 1
    at: 2027-01-01T09:00:00.000Z
    by: claude-opus-5-6
    note: "A made-up light-dependent resistor for the tests"
  - revision: 2
    at: 2027-01-01T10:00:00.000Z
    by: claude-opus-5-6
    note: "Its 3D shape added"
  - revision: 3
    at: 2027-01-01T11:00:00.000Z
    by: claude-opus-5-6
    note: "Its model added"
  - revision: 4
    at: 2027-01-01T12:00:00.000Z
    by: claude-opus-5-6
    note: "Its curve added"
provenance:
  origin: ai
  createdBy:
    kind: agent
    id: claude-opus-5-6
    model: claude-opus-5-6
    provider: anthropic
  createdAt: 2027-01-01T09:00:00.000Z
  modifiedBy:
    kind: agent
    id: claude-opus-5-6
    model: claude-opus-5-6
    provider: anthropic
  modifiedAt: 2027-01-01T12:00:00.000Z
  why: "A made-up part for the tests"
  verification:
    level: unverified
    stale: false
    history: []
---

# LDR-EX1

Made-up 13 mm light-dependent resistors for the tests (3 types), 110-220 V, 210-260 mW

## Known gaps

- This part doesn't exist. Its maker, its datasheet and every number are made up, for the tests of Qixi and of the library's check.
- 2 of the model's checks fail, on purpose: the datasheet's curve is flatter than the gamma in its table.
- The pins aren't numbered. 1 and 2 are our choice; the part has no polarity.
