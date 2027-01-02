/**
 * A footprint's id in words: a part's own one (Zhinü D0556) is "the maker's pads", not its library and hash.
 */
import { isPartFootprint } from "@zhinu/core";

export const footprintName = (libId: string): string => (isPartFootprint(libId) ? `the maker's pads (${libId.split(":")[1]!.replace(/_[0-9a-f]{8}$/, "")})` : libId);
