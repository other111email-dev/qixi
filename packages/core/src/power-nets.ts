/**
 * Power on the net, not as flags on the sheet (batch 14 item 20, D0332).
 *
 * KiCad marks "this net is driven by an outside source" with a `power:PWR_FLAG` symbol: a power symbol
 * whose one pin is a power output (KiCad 9.0.8 eeschema/erc/erc.cpp, ERC_TESTER::TestPinToPin: a
 * net with a power-input pin needs a power-output pin on it; PWR_FLAG's pin is exactly that, and its
 * pin type makes it count in the pin conflict map like any power output). In Zhinü "powered" is a
 * property of the net (`Project.nets`, design format v21), set and shown in the net's card. PWR_FLAG
 * symbols that come from KiCad stay in the sheet for round trips but aren't drawn (scene.ts), and
 * export writes one on every powered net that has none (kicad-io), so `kicad-cli sch erc` agrees.
 *
 * Portable (D0019).
 */
import { z } from "zod";
import type { LibSymbol } from "./model.ts";

/** Who said a net is powered, when and why (D0016). `inferred`: from a PWR_FLAG (import, migration), not said by anyone. */
export const NetPowered = z.object({
  by: z.string(),
  at: z.string(),
  why: z.string().optional(),
  /** What brings the power in, as the person or agent said ("J1"). */
  source: z.string().optional(),
  inferred: z.boolean().optional(),
});
export type NetPowered = z.infer<typeof NetPowered>;

export const NetProps = z.object({ powered: NetPowered.optional() });
export type NetProps = z.infer<typeof NetProps>;

/**
 * KiCad's PWR_FLAG: a power symbol whose only pin is a power output, or anything named PWR_FLAG.
 * (KiCad's power.kicad_sym draws it as a diamond with one hidden power_out pin, value "PWR_FLAG".)
 */
export function isPowerFlag(lib: Pick<LibSymbol, "libId" | "power" | "pins" | "fields">): boolean {
  if (/(^|:)PWR_FLAG$/i.test(lib.libId)) return true;
  return lib.power !== "none" && lib.pins.length === 1 && lib.pins[0]!.type === "power_out" && (lib.fields["Value"] ?? "").toUpperCase() === "PWR_FLAG";
}

/** Nets marked powered, by name. */
export const poweredNets = (p: { nets?: Record<string, NetProps> | undefined }): Set<string> =>
  new Set(Object.entries(p.nets ?? {}).filter(([, v]) => v.powered).map(([k]) => k));

/** Is this rail name a negative supply (drawn pointing down, like ground)? "-12V", "−5V", "VEE", "VSS", "V-". */
export const isNegativeRail = (net: string) => /^[-−]|^V(EE|SS)\b|^V-$|NEG/i.test(net.trim());
/** Is this a ground net (GND, AGND, GNDA, Earth, Chassis, 0V)? */
export const isGroundRail = (net: string) => /^(GND\w*|\w*GND|EARTH|CHASSIS|0V)$/i.test(net.trim());
/** Which way a rail symbol points when upright: positive rails up, negative rails and ground down. */
export const railPointsDown = (net: string) => isGroundRail(net) || isNegativeRail(net);
