/**
 * The agent tools for cable routes (Qixi Q0025, batch 33 n2), part of NIULANG_TOOLS (tools.ts). A route is a tree of
 * ends (the cable cell's connectors, mated where they plug in), waypoints and branches; there is no Y kind. Words with
 * the numbers: lengths, bend radii, slack, what it runs into.
 */
import { ROUTE_LIMITS } from "@niulang/core";
import { z } from "zod";
import type { NiulangTool } from "./tools.ts";

const ASM = z.string().describe("The assembly: its cell id, assembly id or title. niulang_cells lists them.");
const ROUTE = z.string().describe("The route: its id, title or ref (W1). niulang_routes lists them.");
const ON = z.object({ instance: z.string().describe("instance id or alias"), ref: z.string().describe("as a mate's end: a named ref, `hole:P5`, `face:top`, a ref's name") });
const V3 = z.tuple([z.number(), z.number(), z.number()]);

export const ROUTE_TOOLS: NiulangTool[] = [
  {
    name: "niulang_routes",
    method: "route.get",
    description: "An assembly's cable routes (or one): each one's length first (route + slack: the number for the cable's Cable_Length), the length between each pair of ends and each conductor's, the bundle diameter per branch, the bend radius and what to fix (unmated ends, corners tighter than the minimum). Reads only.",
    input: { assembly: ASM, route: ROUTE.optional() },
    run: async (a, call) => (await call("route.get", { assembly: String(a.assembly), ...(a.route ? { route: String(a.route) } : {}) })).text,
  },
  {
    name: "niulang_route_set",
    method: "route.set",
    description: "Add or change a cable route in an assembly (the route lives in the assembly the cable is installed in, not in the cable cell). Give the cable cell (cable: its id; leave it out for loose leads and give profile.conductors), its ref (W1), one end per connector of the cable cell (id: the connector's ref in the cable's schematic, J1; at: where it plugs in, {instance, ref} as a mate's end, e.g. the board's J1 face or a hole), waypoints (points: {id, at: [x,y,z] mm} or {id, on: {instance, ref, offset}} to follow a part), and branches (each {id, path: [ids]} from an end through waypoints to an end or a breakout point). A Y or a 5-way harness is just more branches meeting at a point: there is no Y kind. Optional bendRadius (the cable's minimum, mm), slack ({mm} or {percent}), profile ({gauge: '26 AWG', sleeve: {wall}}). In Manual mode your route waits as a proposal for the person. Then call niulang_route_length to propose the cable's length.",
    input: {
      assembly: ASM,
      id: z.string().optional().describe("An existing route's id to change it"),
      title: z.string(),
      cable: z.string().optional(),
      ref: z.string().optional(),
      ends: z.array(z.object({ id: z.string(), at: ON.optional(), point: V3.optional(), flip: z.boolean().optional(), lead: z.number().optional() })).max(ROUTE_LIMITS.ends),
      points: z.array(z.object({ id: z.string(), at: V3.optional(), on: ON.extend({ offset: z.number().optional() }).optional() })).max(ROUTE_LIMITS.points).optional(),
      branches: z.array(z.object({ id: z.string(), path: z.array(z.string()).max(ROUTE_LIMITS.path) })).max(ROUTE_LIMITS.branches),
      bendRadius: z.number().optional(),
      slack: z.object({ mm: z.number().optional(), percent: z.number().optional() }).optional(),
      profile: z.object({ gauge: z.string().optional(), conductorOd: z.number().optional(), insulation: z.number().optional(), sleeve: z.object({ wall: z.number(), name: z.string().optional() }).optional(), conductors: z.number().optional(), diameter: z.number().optional() }).optional(),
    },
    run: async (a, call) => {
      const { assembly, ...route } = a as Record<string, unknown>;
      return (await call("route.set", { assembly: String(assembly), route: route as never })).text;
    },
  },
  {
    name: "niulang_route_move_point",
    method: "route.set",
    description: "Move one waypoint of a route (the way the person drags it in Niulang): to `at` (assembly mm), or pin it to a part's face with `on` (it then follows that part). Answers the route's new length and bends.",
    input: { assembly: ASM, route: ROUTE, point: z.string().describe("The waypoint's id"), at: V3.optional(), on: ON.extend({ offset: z.number().optional() }).optional() },
    run: async (a, call) => {
      const got = (await call("route.get", { assembly: String(a.assembly), route: String(a.route) })).routes[0];
      if (!got) throw new Error(`no route ${String(a.route)}`);
      const r = got.route;
      if (!r.points.some((p) => p.id === a.point)) throw new Error(`${r.title} has no waypoint ${String(a.point)} (its points: ${r.points.map((p) => p.id).join(", ") || "none"})`);
      if (!a.at && !a.on) throw new Error("give `at` or `on`");
      const points = r.points.map((p) => (p.id === a.point ? { id: p.id, ...(a.at ? { at: a.at as [number, number, number] } : {}), ...(a.on ? { on: a.on as never } : {}) } : p));
      const { id, title, cable, ref, ends, branches, bendRadius, slack, profile } = r;
      return (await call("route.set", { assembly: String(a.assembly), route: { id, title, ends, points, branches, ...(cable ? { cable } : {}), ...(ref ? { ref } : {}), ...(bendRadius ? { bendRadius } : {}), ...(slack ? { slack } : {}), ...(profile ? { profile } : {}) } })).text;
    },
  },
  {
    name: "niulang_route_remove",
    method: "route.remove",
    description: "Remove a cable route from an assembly (in Manual mode only your own proposals).",
    input: { assembly: ASM, route: ROUTE },
    run: async (a, call) => (await call("route.remove", { assembly: String(a.assembly), route: String(a.route) })).text,
  },
  {
    name: "niulang_route_length",
    method: "route.length",
    description: "Compare a cable's routes with its Cable_Length (on its W part on the system sheet, in Zhinü) and propose the length: route + slack, rounded up to 10 mm, the longest of every assembly it's routed in (named); for a bought cable the next of its stock lengths (Cable_Stock_Lengths, or `stock` here), or none long enough. Too short is a warning, too long a note. When it differs: if the person lets you edit directly (Auto), it's written at once as yours, unverified, and waits for them to approve (Keep) or undo (Drop) in Niulang's Routes; in Manual mode it waits as a proposal. Never blocks: carry on with the rest of the design. apply: false only answers.",
    input: { assembly: ASM, route: ROUTE, apply: z.boolean().optional(), stock: z.array(z.number()).optional().describe("Stock lengths in mm, when the cable part doesn't list them") },
    run: async (a, call) => (await call("route.length", { assembly: String(a.assembly), route: String(a.route), ...(a.apply === false ? { apply: false } : {}), ...(Array.isArray(a.stock) ? { stock: a.stock as number[] } : {}) })).text,
  },
  {
    name: "niulang_route_drive",
    method: "route.drive",
    description: "The drive sweep for a cable: drive a joint (mate: an angle or distance mate; or instance + motion: a part's free movement, as niulang_drive) from `from` to `to` in `count` steps (default the joint's stored limits, 21 steps); the route re-fits as its ends move. Says the tightest slack (the cable's Cable_Length, or its length as routed, less the run it needs) and where, the smallest bend radius and where, and what the cable runs into over the travel (a mesh check; the leads out of the connectors are left out). Use it for service loops on hinges, drawers, sliders. Writes nothing.",
    input: { assembly: ASM, route: ROUTE, mate: z.string().optional(), instance: z.string().optional(), motion: z.number().int().nonnegative().optional(), from: z.number().optional(), to: z.number().optional(), count: z.number().int().optional(), clash: z.boolean().optional().describe("Check clashes (default on)") },
    run: async (a, call) => (await call("route.drive", { ...(a as object), assembly: String(a.assembly), route: String(a.route) } as never)).text,
  },
];
