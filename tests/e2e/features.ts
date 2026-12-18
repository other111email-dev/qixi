/**
 * Which add-ons the e2e server runs with (D0127): ZHINU_E2E_FEATURES = "all"
 * (default), "core", or ids. The config passes it on as $ZHINU_FEATURES;
 * specs of an add-on skip when it is off.
 */
import { parseFeatureList } from "@zhinu/core";

export const E2E_FEATURES = process.env["ZHINU_E2E_FEATURES"] ?? "all";
const ON = new Set(parseFeatureList(E2E_FEATURES));

/** Whether these add-ons are on in this run. */
export const addonsOn = (...ids: string[]) => ids.every((id) => ON.has(id));
/** For test.skip: why a spec doesn't run in this mode. */
export const offReason = (...ids: string[]) => `needs the ${ids.join(", ")} add-on${ids.length > 1 ? "s" : ""} (ZHINU_E2E_FEATURES=${E2E_FEATURES})`;
export const coreOnly = ON.size === 0;
