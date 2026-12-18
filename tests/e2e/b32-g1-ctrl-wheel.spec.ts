/** Batch 32 g1 in Chromium: Ctrl+wheel over the Plot window (the checks are in b32-g1-ctrl-wheel.shared.ts). */
import { test } from "@playwright/test";
import { ctrlWheelSpec } from "./b32-g1-ctrl-wheel.shared.ts";

ctrlWheelSpec(test, "projects/b32g1-plot-chromium");
