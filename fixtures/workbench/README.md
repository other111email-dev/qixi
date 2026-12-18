# Workbench tab test data (D0088)

Made for Zhinü's tests, not copied from anywhere:

- `sample-datasheet.pdf`: a two-page made-up "datasheet" with a pin table, written by `make-pdf.ts`
  (`node fixtures/workbench/make-pdf.ts`). The ZX100 part doesn't exist.
- `step-response.csv`: an RC step response (plot tab), header units as "time (s)".
- `parts.csv`: a small read-only CSV (table tab).

Used by `tests/e2e/workbench.spec.ts`, which opens this folder in the explorer.
