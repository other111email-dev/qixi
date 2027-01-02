export * from "./adapters.ts";
// The file explorer (Zhinü D0139, moved here in batch 9, D0227).
export * from "./Explorer.tsx";
// The shared Open… dialog (batch 31 f4 / f7, Q0017): Recent runs, Cells, Knowledge base, This computer.
export * from "./OpenDialog.tsx";
// Deleting from Files, the same in both apps (batch 31 f10, Q0017).
export * from "./DeleteDialog.tsx";
// The Items tree (Zhinü D0298, batch 12).
export * from "./ItemsTree.tsx";
// A cell's rows in the Workspace tree: its views, the same in both apps (batch 34 w1, Q0029).
export * from "./view-rows.ts";
// The Knowledge window: a cell's wiki, the same in both apps (Qixi Q0043, batch 38 b6).
export * from "./knowledge/KnowledgeWindow.tsx";
export type { CircuitActs } from "./knowledge/Circuits.tsx";
// The ink layer (Zhinü D0073, D0074, D0107, D0128; moved here in batch 9, D0227).
export * from "./ink/draw.ts";
export * from "./ink/playback.ts";
export * from "./ink/draw-mode.ts";
export * from "./ink/InkLayer.tsx";
export * from "./ink/InkSurface.tsx";
export * from "./ink/PanelInkTarget.tsx";
export * from "./ink/design-target.ts";
export * from "./ink/file-ink.ts";
export * from "./ink/UniversalInk.tsx";
export * from "./ink/DrawTools.tsx";
// The chat core (Zhinü D0025, D0074, D0137, D0144; moved here in batch 9, D0227).
export * from "./chat/chat-store.ts";
export { boxText } from "./chat/box-text.ts";
export * from "./chat/commands.ts";
export * from "./chat/queue.ts";
export * from "./notices/go-to.ts";
export { beginNotices } from "./notices/notices.ts";
export * from "./chat/images.ts";
export * from "./chat/Markdown.tsx";
export * from "./lazy-panel.tsx";
export * from "./this-computer.ts";
export * from "./kb-download.ts";
export * from "./katex-lazy.ts";
export * from "./early-whoami.ts";
export * from "./reconnect.ts";
export * from "./plain-error.ts";
export * from "./keep-typed.tsx";
export { lostWords, notSaved, savingPrefs } from "./settings/not-saved.ts";
export * from "./chat/agent-modes.ts";
export * from "./chat/Chat.tsx";
export * from "./chat/is-owner.ts";
export * from "./chat/AiPicker.tsx";
export { AddAiHost } from "./add-ai/AddAiHost.tsx";
export { openAddAi, openWelcome, useBeforeWelcome } from "./add-ai/open.ts";
// An agent points at a button by its name (Qixi Q0127).
export * from "./point/follow.ts";
export * from "./chat/ChatChats.tsx";
export * from "./chat/chat-bar.ts";
// The whiteboard's drawing core and a whiteboard over a WhiteboardStore (Zhinü D0142, D0173; shared in batch 9, D0228).
export * from "./whiteboard/view.ts";
export * from "./whiteboard/draw.ts";
export * from "./whiteboard/editor.ts";
export * from "./whiteboard/first.ts";
export * from "./whiteboard/shape-words.ts";
export * from "./whiteboard/Whiteboard.tsx";
export * from "./ink/ink-ops.ts";
export * from "./ink/across-store.ts";
export * from "./ink/page-ink.ts";
export { drawToChat } from "./chat/rooms/ink-to-room.ts";
// The chat's microphone and camera (Zhinü D0036, D0144, D0145; shared in batch 10, D0234).
export * from "./media/voice.ts";
export * from "./media/voice-failed.ts";
export * from "./media/Mic.tsx";
export { useClearTalk } from "./shell/clear-talk.ts";
export * from "./media/NoSpeech.tsx";
export * from "./media/camera.ts";
export * from "./media/CameraCapture.tsx";
// The session map (Zhinü D0078, D0150, D0160; shared in batch 10, D0234).
export * from "./session-map/SessionMap.tsx";
export * from "./session-map/leaves.ts";
// The app shell (batch 10 item 4, D0234): the top bar both tools share, and the tool manifest.
export * from "./shell/ShellBar.tsx";
export * from "./shell/PeopleHere.tsx";
export * from "./shell/pointers.tsx";
// A phone: which layout, its one window, what is at its sides, a window's rows, full screen (Qixi Q0126).
export * from "./shell/narrow.ts";
export * from "./shell/phone-dock.ts";
export * from "./shell/full-screen.ts";
export * from "./shell/phone-side.ts";
export * from "./shell/PhoneRows.tsx";
export * from "./shell/TaskHere.tsx";
// The design dropdown both tools share (batch 12 item 9, Zhinü D0294).
export * from "./shell/DesignPicker.tsx";
export * from "./shell/picker-sections.ts";
// Find a cell… and the Add a cell form's shell, with the one cell search (batch 26 d9 / d14, Niulang 0221).
// Only names the shared cell search (./cells/cell-search.ts, D0469) doesn't also export: a named re-export would shadow its `export *` (the mockup check found pageItems and searchCells shadowed).
export { capGroups, score as cellSearchScore, type SearchItem as CellSearchItem } from "./shell/cell-search.ts";
export * from "./shell/CellFinder.tsx";
export * from "./shell/AddCellForm.tsx";
export * from "./shell/manifest.ts";
// Window buttons, pop-outs and zoom per window (batch 11 item 8, Zhinü D0255, Niulang D0025).
export * from "./shell/windows.tsx";
export { type LayoutJson, withGaps } from "./shell/wide-layout.ts";
export { dropOverlay, toOwnWindow } from "./shell/window-tabs.ts";
export * from "./shell/window-palette.ts";
export * from "./shell/before-close.ts";
// Showing never moves the view (Q0044): the edge marker and the other-sheet line.
export * from "./edge-marker.tsx";
export * from "./example-news.tsx";
// The card a walkthrough is played on (Zhinü D0193, Niulang 0260).
export * from "./walkthrough-card.tsx";
export * from "./shell/popout-windows.ts";
export * from "./shell/title-slots.ts";
export * from "./shell/files-window.tsx";
export { kbPage, useKbHere } from "./kbs/kbs.ts";
export { ACCOUNT_TITLE, type AccountPart, openAccount, useAccountWindow } from "./account/account-open.ts";
export { projectFile, saveFile } from "./account/project-file.ts";
export { AccountPage } from "./account/account-page.ts";
export * from "./shell/window-zoom.ts";
// The key listener and the hotkey index (batch 11 item 9, Zhinü D0256, Niulang D0025).
export * from "./shell/keys.ts";
export * from "./shell/HotkeyIndex.tsx";
// Commands by their words: the key strip and find a command (D0262, amending D0035), shared by every window.
export * from "./commands/registry.ts";
export * from "./settings/clock.ts";
export * from "./commands/KeyStrip.tsx";
// Settings, one window per tool (batch 12 item 13, Zhinü D0295–D0297, Niulang D0047–D0048).
export * from "./settings/model.ts";
export * from "./settings/Settings.tsx";
export * from "./settings/sections.tsx";
export * from "./settings/ModelSettings.tsx";
export * from "./settings/commands.ts";
export { applyLanguage } from "./shell/language.tsx";
export { applyViewCube, setViewCubeShown, useViewCubeShown, viewCubeShown } from "./shell/view-cube-shown.ts";
export { noteError, watchErrors } from "./settings/problem.ts";
export * from "./media/talk-ink.ts";
export * from "./media/talk-points.ts";
export * from "./media/talk-send.ts";

// The library view's inputs → output → card, shared by Zhinü and Niulang (Zhinü D0376, Niulang D0130).
export * from "./library/CellFunction.tsx";
export * from "./library/LibraryBrowser.tsx";
export * from "./library/ViewColumn.tsx";
export { CellTags, PartNumbers, TagFilter } from "./library/PartNumbers.tsx";
// Get libraries, in both Library views (Qixi Q0577).
export * from "./library/GetLibraries.tsx";
export { useJoinAsks } from "./settings/join-asks.ts";
export { useOpenReports } from "./safety/open-reports.ts";
export { type SafetyClient, safetyOf } from "./safety/safety-host.ts";
// The library window's frame both apps use, and a splitter any window can use (batch 18, Zhinü D0382, Niulang D0134).
export * from "./library/LibraryFrame.tsx";
// "model not reported" beside a library entry's provenance (batch 37 s2).
export * from "./library/model-note.tsx";
export * from "./shell/Splitter.tsx";
export * from "./cells/cell-search.ts";
export * from "./cells/cell-name.ts";
// The live run's buzzers in the browser, and whose run it is, in both apps (batch 46, Zhinü D0532, D0533).
export * from "./live/live-sound.ts";
export * from "./live/LiveSoundControls.tsx";
export * from "./live/WhoseRun.tsx";
