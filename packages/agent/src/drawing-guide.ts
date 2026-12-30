/**
 * Drafting rules for every agent (batch 33 g2, D0512). Before this they lived only in the built-in chat's
 * system prompt (agent.ts), so agents coming in through MCP (Claude Code, which drew g13's switching demo as
 * a page of label stubs) never saw them (Ben, 2026-12-11: "is there way to encourage agents to draw
 * schematic nicely human readable?"). Now one text, used three ways: the chat's prompt, the MCP server's
 * instructions (short form) and the `schematic_drawing_guide` tool (long form); the drawing tools'
 * descriptions point at it, and `check_readability` checks the result with plain code.
 */

/** The rules in one paragraph (the chat's system prompt). */
export const DRAFTING_RULES = `Draw schematics a good engineer would be proud of. Readability comes first, compactness second: never squeeze parts together or tangle wires just to save space. Signal flows left to right (inputs left, outputs right); positive supplies at the top, ground at the bottom; parts of one function (a filter, a regulator, an amplifier stage) sit together, and separate functions get some space between them. Keep wires short, straight and orthogonal; avoid crossings and 4-way junctions; for long or crossing runs use net labels instead of wires, but never a pair of labels where a short wire would do. Several identical parts (decoupling caps, a resistor bank) go in a neat row or column (place_array) joined by rails (connect_chain). Grow the drawing next to what's already there instead of sprawling; check layout_info before placing a block. If the person's page is bounded, everything must stay on the paper: plan the block to fit, and if it can't, say so and suggest another sheet or a larger page rather than cramming. When you finish drawing by hand, run check_cell (it says how the drawing reads) and mend what it finds; draw_circuit has done all of this itself.`;

/** The short form, for the MCP server's instructions. */
export const DRAFTING_RULES_SHORT = `Drawing schematics (D0512): draw so a person can read it. Signal left to right, positive supplies up, ground down, parts of one function together, short orthogonal wires, net labels only for long or crossing runs (never a label pair where a short wire would do), no text over parts. Read schematic_drawing_guide before drawing more than a few parts; run check_readability when you finish and fix what it finds.`;

/** The long form: the `schematic_drawing_guide` tool. */
export const SCHEMATIC_DRAWING_GUIDE = `# Drawing a schematic people can read (D0512)

A schematic is read by people long after it was drawn. Draw it the way a careful engineer would on paper.
These rules hold for every agent, in Zhinü's chat or through MCP. check_readability checks most of them with
plain code: run it when you finish (and after big changes) and fix what it lists.

## Before you place anything
- Plan the page: what goes left (inputs, connectors in), right (outputs), top (supplies in, regulators),
  bottom (ground). layout_info says what's already there and where there's room.
- Group by function: an input filter, a regulator, an amplifier stage, a driver. Leave about 10–15 mm
  between groups; parts inside a group sit close (2.54 mm grid, pins lined up).

## Parts
- Common parts come from Zhinü's generic library (place_part / place_library_part with a kind and value:
  resistor, capacitor, inductor, diode, LED, switch, fuse, battery, V and I sources, ground and rails),
  drawn in the person's symbol style. Don't make your own symbol for them.
- Orientation: in a signal path a two-pin part lies along the signal (horizontal); a part to a supply or
  to ground stands up (vertical), its top pin to the signal, its bottom pin to ground.
- An IC's inputs on its left, outputs on its right where the symbol allows; its supply pins up, ground down.
- References and values next to their part, never over another part, a wire or another text.

## Wires and labels
- Wire parts that sit near each other: connect (straight or L-shaped) or draw_wire through the bends.
  Horizontal and vertical only, no wire across a part's body, as few crossings as you can.
- Net labels (add_label) for long runs, runs that would cross a lot, and nets that go to another page.
  Two labels a few millimetres apart joining one net read worse than the wire they replace.
- Never a page of label stubs: when most pins carry a label and no wire, redraw with wires.
- Give every net that carries a signal or supply a name saying its function (vin, vout, fb, v3v3; D0502).

## Supplies
- add_power: positive rails point up, ground and negative rails down, each on a short stub of wire,
  never on top of a part. One ground symbol per place it's needed is fine; don't run long ground wires.
- KiCad's PWR_FLAG isn't drawn in Zhinü: mark_powered says a net is supplied from outside.

## The page
- Everything on the paper (set_page_size for a bigger one, or add_page for a second page).
- Rows of identical parts (decoupling caps, an LED bank) go in a row or column: place_array, connect_chain.

## Check
- check_readability: overlapping texts and parts, wires across parts, label stubs, small parts joined only by labels (an IC's pins out to labels are fine),
  parts far from what they connect to, ground pointing up, anything off the page. A score out of 100 and
  each finding with what would read better; show: true marks them on the sheet like the electrical check.
- check_cell: the electrical check (it also gives the readability score in one line).
`;
