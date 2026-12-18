/**
 * What a tool gives the shell (batch 10 item 4, D0234): its name, its companion, its windows and where they
 * open, and its extras for the shared windows. The shell's own windows (Files, Chat, Whiteboards, Session map,
 * Settings) have the same names and places in every tool; a tool's windows are its domain (Zhinü: schematic,
 * board, library, simulate, lab…; Niulang: Items, 3D, Details).
 *
 * Batch 10 builds the bar (ShellBar), the chat's mic and camera, the session map and the companion on this;
 * the dock layout itself (App.tsx's window wiring) is still each app's and moves here next (D0234 "Not done").
 */
import type { ReactNode } from "react";
import type { Character } from "../companion/character.ts";
import type { SlashCommand } from "../adapters.ts";

/** A window of the tool's own. */
export interface ToolWindow {
  id: string;
  title: string;
  /** Where it opens first: beside which window, on which side. */
  at?: { beside?: string; side?: "left" | "right" | "above" | "below"; width?: number };
  /** A top-bar button for it (the label; none: no button). */
  button?: { label: string; title: string };
}

export interface ToolManifest {
  /** "zhinu", "niulang". */
  id: string;
  /** "织女 Zhinü". */
  brand: string;
  /** localStorage key of the light/dark choice (@qixi/ui useTheme). */
  themeKey: string;
  companion: Character;
  /** Event the name button sends to call the companion. */
  companionCall: string;
  /** The tool's windows, in the order their buttons appear. */
  windows: ToolWindow[];
  /** Slash commands the chat answers with no model (hard rule 1). */
  slashCommands?: (ctx: never) => SlashCommand[];
  /** Beside "What leaves this computer" in the session map. */
  sessionMapExtra?: () => ReactNode;
}

/** The shell's own windows: same ids, titles and buttons in every tool. */
export const SHELL_WINDOWS = {
  files: { id: "explorer", title: "Files" },
  chat: { id: "chat", title: "Chat" },
  whiteboards: { id: "whiteboard", title: "Whiteboards" },
  sessionMap: { id: "session", title: "Session map" },
  /** Settings (Zhinü D0295; was "Features", whose id stays an alias: SETTINGS_ALIASES). */
  settings: { id: "settings", title: "Settings" },
} as const;
