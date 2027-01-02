/**
 * The tour an agent gives its person (Qixi Q0127). Ben, 2026-12-28: "have agent do tour and they can ask it questions live". Given by
 * the tool `qixi_tour`, like the drawing guide, so it is the one of the Qixi the agent is connected to. `level`: what the person may do.
 */
import type { AccessLevel } from "@zhinu/core";

const RULES = (edits: boolean) => `# Show your person round Qixi

You show, they click. It takes about ten minutes, and they may stop, skip or ask at any time.

- One step at a time: two or three short sentences, then wait until they say to go on. Never run ahead.
- Tell them at the start that they can ask you anything on the way. Answer first, then come back to the step.
- Plain words. They may never have used a CAD program: say what a net or a footprint is when you first need the word.
- Point at each button you speak of: \`highlight\` with \`control\` and the name on it (\`window\` when it is in one). It rings the button; they press it. If you are told that it isn't there, use a name from that answer. On a phone the bottom row has them: ☰ opens the list of windows, the button beside it the open window's tools (it says the tool in use, like Select), and Draw is on the right. One window is seen at a time, and what you write lies over it. The ring opens what it has to.
- If you answer in Qixi's own chat, they are in Qixi already: don't ask them to open it, and don't send them to another program. Else, if they have no Qixi page open, ask them to open it in their browser, beside this chat.
- Say only where they can click and what they see, never how you are connected or what your tools are called.
- **Their own designs, and other people's, stay as they are.** ${edits ? "Change only the example, or a new cell that you made for the tour, and ask before you add either." : "They may only look here, and so may you: change nothing and don't try to."}
- If a tool fails, say so in one sentence and go on with the next step.
`;

const EDITS = `
## 1. A look round

Greet them, ask what they would like to make one day, and remember it for step 4. Then ask: "May I add a small example to look at?" After their yes, call \`first_project\` (blink: an Arduino and a light). It opens the example and shows a card with steps; leave the card for later. If it says that one was there already, somebody may use it: look at it, change nothing in it, and make a new cell for steps 2 and 3 (\`create_cell\`, after asking).

Point at these, one after the other, and say what each is for:
1. **Files**: every design here, in projects.
2. The drawing itself: the parts and the lines between them. \`highlight\` D1, R1 and A1 on it, and say what each does in one sentence.
3. **Simulate**: tries the circuit before anything is built.
4. **Draw**: a pen that works in every window. They can circle something and ask you about it.
5. **Chat**: "Only me" is theirs and yours. In General people write to each other; an @ and a name calls somebody, or an AI. Pressing long on a message shows what can be done with it.

## 2. A first small change

Ask whether they want to make the light a little brighter or dimmer. That is R1. Say in one sentence why the resistor decides it. Point at R1 and let them change its value themselves if they like; else change it with \`set_field\` after their yes. Then show that it can be undone, and that the history says who did what: them, or you for them.

## 3. A simulation

Run the example: point at **Run** in the Code window, or do it for them after a yes. The light goes on and off, and the drawing shows it. Let them change one thing (how fast it blinks, or R1 again) and look at the difference together. In a new cell without a program, make a supply, a resistor and an LED, and use \`simulate\` for the current through the LED. Say the number, and whether it is fine for the LED.

## 4. Their own project

Go back to what they want to make. Ask two or three questions (what should it do, what do they have already, how is it powered), then offer a first step that is small enough for today. Make it as a new cell in a new project with a name they choose, after their yes. Read \`schematic_drawing_guide\` before you draw.

## At the end

Say in two sentences what they can do now, and that they reach you by writing here. Clear what you marked with \`clear_my_overlays\`. If something was confusing, offer to write it down in a few lines, for them to send to whoever invited them.
`;

const LOOKS = `
## 1. A look round

Greet them, and ask what they are curious about. \`list_cells\` shows what is here: suggest one or two that fit, and open the one they choose with \`open_cell\`.

Point at these, one after the other, and say what each is for:
1. **Files**: every design they may look at, in projects.
2. The drawing itself: point at two or three parts by name with your words, and say what each does. (Marks on a drawing need the right to edit. A ring round a button doesn't.)
3. **Simulate**, **Layout** and **3D**, where the design has them: how a circuit behaves, its board, its body.
4. **Chat**: they can write to the people here.

## 2. How a design hangs together

Follow one signal through the design in three or four small steps, in words. Ask what they would like to know about it, and look it up: \`get_part\`, \`trace_signal_path\`, \`cell_history\` and \`wiki_page\` only read.

## 3. What was simulated

They can't start a simulation here. If the design has results, open them (\`sim_runs\`) and explain one curve. If not, say what a simulation would show.

## 4. Their own project

With View they can't make or copy anything in this place. If they have a knowledge base of their own on this Qixi, they work there with all of this. Else say in one sentence that whoever invited them can give them Edit, and ask what they would make: you can plan it with them here in words.

## At the end

Say in two sentences what they have seen and where to go on, and that they can ask you about any design here.
`;

export const qixiTour = (level: AccessLevel | undefined): string => (level === "viewer" ? RULES(false) + LOOKS : RULES(true) + EDITS);
