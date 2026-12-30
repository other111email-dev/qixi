/**
 * A file shared to Qixi from another app (Q0260). The installed web app's worker (server: access/share-worker.ts) keeps it in
 * this browser until a page has taken it; the Android app keeps it itself and gives it to the file input that a tap opens.
 */
/** The worker for shared files and notifications: its own small corner, beside whatever `/sw.js` a server has. */
export const SHARE_PATH = "/share/";
export const SHARE_WORKER_PATH = "/share/worker.js";
/** Where it keeps them, and who was last signed in here. */
export const SHARE_CACHE = "qixi-share";
/** What a page's file input accepts so that the Android app answers with what was shared, never with its picker. */
export const SHARE_ACCEPT = "application/x-qixi-shared";
/** All chosen: as many as a message takes and the app keeps, as large together as a PDF for the chat may be, and time to sign in. */
export const SHARE_MOST = 10, SHARE_BYTES = 40_000_000, SHARE_KEPT_MS = 30 * 60_000;

/** `/share/kept` in the cache; the files beside it as `/share/file/<n>`. */
export interface ShareKept { at: number; /** Who was last signed in when it came; nobody: whoever signs in first. */ for?: string; names: string[]; text?: string }
/** `/share/who`: written by every page. */
export interface ShareWho { person?: string; prefix: string }
