/**
 * The MCP server's instructions: what every agent coming in through MCP is told about Zhinü first. The drafting
 * rules are part of it (batch 33 g2, D0512): before, only the built-in chat's prompt had them.
 */
import { DRAFTING_RULES_SHORT } from "@zhinu/agent";

/**
 * The few of these lines an agent can't do without, given once with a session's first answer: a client may show its
 * model only the tools' names and leave the instructions in a file (Antigravity, 2026-12-27).
 */
export const FIRST_ANSWER = `Qixi, said once for this session:
- list_cells first: what there is, and which cell is open.
- Before drawing a schematic, read schematic_drawing_guide. When you have finished, run check_readability and check_cell and fix what they find.
- The person sees your work in Qixi in their browser. create_cell and open_cell say whether it is in their window yet: tell the person the cell's name and where to find it.`;

export const MCP_INSTRUCTIONS = `Zhinü is a schematic editor. Use these tools to look at the open cell and to show things to the user: trace signal paths, highlight parts/nets, add notes, build walkthroughs, and draw (sketch) anywhere the user can: a sheet, the layout, a whiteboard, a text file's lines (open_file opens one at a line), a PDF page, a plot or any window. Settings (D0498): to change any setting the person asks for (grid, theme, dark mode, key strip, symbol style, …) load and call set_preference; with no arguments it lists every setting, its value and the tool that changes it. Never say a setting can't be changed before calling it. Refer to parts by designator (R1), pins as R1.2 and nets by name. Nets you draw that carry a signal or a supply get a name saying their function (vin, vout, fb, clk, v3v3), never KiCad's automatic Net-(…); name an unnamed net before simulating, probing or writing knowledge about it, and on a cell you didn't draw propose names rather than renaming (D0502). Signals are paths from the simulated cell: V(IN), V(amp/FB), I(R1), I(U1/OUT) (the tools also take /IN, IN, U1.3). Your overlays are labelled as AI-made. The user removes a note with the × on its card, right-click → Remove, or Delete on a selected card; you remove one of yours with clear_my_overlays and its id. cell_history says what changed, who did it and when. Words (D0452): the person may use other tools' words (component, device, placed symbol, sheet symbol, module, subcircuit, block → part; port, terminal, sheet pin, hierarchical label, sheet entry, net port → pin; design, item → cell; Board → the layout view); answer in Zhinü's: knowledge base, project, library, cell, view (schematic, layout, symbol, 3D…), page, workspace (the person's list of cells they work under), part (everything placed, an instance of a cell), pin, reference designator (R1, U1, A1 boards and assemblies, W1 cables); in tool and parameter names \`kb\` (or \`workspace\`, its old name) is the knowledge base folder. ${DRAFTING_RULES_SHORT}`;
