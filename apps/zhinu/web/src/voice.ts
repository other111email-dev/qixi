/**
 * Voice input (D0036): record in the browser, transcribe on the Qixi server
 * (Whisper on this machine), then either run a simple command right away
 * ("undo", "rotate") or send the words to the chat agent. The recorder and the
 * mic button are shared with Niulang (@qixi/workbench, D0234); the schematic's
 * spoken commands are Zhinü's and stay here.
 */
import type { EditAction } from "@zhinu/core";

/** Short spoken commands that need no AI: the whole utterance must match. */
const COMMANDS: [RegExp, EditAction][] = [
  [/^(undo|undo that)$/, "undo"],
  [/^redo$/, "redo"],
  [/^(rotate|rotate it|turn( it)?)$/, "rotate"],
  [/^(mirror|flip|mirror (it )?(left right|horizontally))$/, "mirrorH"],
  [/^(flip vertically|mirror (it )?(up down|vertically))$/, "mirrorV"],
  [/^(delete|delete (it|that)|remove( it| that)?)$/, "remove"],
  [/^(cancel|escape|stop|never mind)$/, "cancel"],
  [/^((draw )?(a )?wire)$/, "wire"],
  [/^(add (a )?part|place (a )?part)$/, "addPart"],
  [/^((add )?(a )?label)$/, "label"],
  [/^(move( it| that)?)$/, "move"],
  [/^(edit (the )?value|change (the )?value)$/, "editValue"],
  [/^(zoom to fit|fit|zoom out|show everything)$/, "fit"],
  [/^(hot ?keys|show (the )?hot ?keys|help)$/, "help"],
];

export function voiceCommand(text: string): EditAction | undefined {
  const t = text.toLowerCase().replace(/[.,!?;:]/g, "").replace(/\s+/g, " ").trim();
  return COMMANDS.find(([re]) => re.test(t))?.[1];
}
