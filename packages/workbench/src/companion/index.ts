// The companion (Zhinü D0131, D0147, D0153, D0195; moved here in batch 10, D0235): one code, a character per tool.
export * from "./character.ts";
export * from "./settings.ts";
export * from "./signals.ts";
export { CALL_EVENT, Companion, type CompanionDock, type CompanionProps, HELPER_AFTER, READING } from "./Companion.tsx";
export { HELPER_OFF, HELPER_WALK, type HelperInput, type HelperPhase, type HelperState, helperSpot, helperStep } from "./helper.ts";
export { ZHINU_CHARACTER } from "./characters/zhinu.ts";
export { NIULANG_CHARACTER } from "./characters/niulang.ts";
export { newPair, type Pair } from "./pair.ts";
export { followArmRuns, followHandoffs, HANDOFF_EVENT, type Meeting, signalHandoff, type Side } from "./handoffs.ts";
