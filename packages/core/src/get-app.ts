/**
 * Qixi on a phone's home screen or as a window of its own on a computer (Qixi Q0180, step 1): what a page says where the
 * browser gives it no button for that. Data and not code, because the sign-in page has the same words in a script of its
 * own (packages/server access/page.ts). The first line whose pattern is in the browser's name holds.
 *
 * The iPhone's two taps: https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios (read 2026-12-28).
 */
export const APP_WAYS: readonly (readonly [pattern: string, words: string])[] = [
  // An iPad says it is a Mac; only its touch points tell.
  ["iPhone|iPad|iPod|Macintosh.* touch$", "Tap Share (it may be behind the menu button beside the address), then Add to Home Screen."],
  ["Android", "Open the browser's menu, then Install app or Add to Home screen."],
  ["Edg/", "Open Edge's menu, then Apps, then Install this site as an app."],
  ["Chrome/", "Open Chrome's menu, then Cast, save, and share, then Install page as app. Another browser may have it in its own menu."],
  ["Macintosh.*Version/", "In Safari's menu File, choose Add to Dock."],
  ["", "This browser can't do it. Open this address in Chrome or Edge, or on your phone."],
];
/** WebKit (webkit.org/blog/14787, iOS 17.2): the app gets a copy of Safari's cookies when it is added, and shares nothing with Safari afterwards. */
export const APP_IPHONE = APP_WAYS[0]![0];
export const APP_IPHONE_FIRST = "Sign in here first: then the app is signed in too.";

/**
 * The phone's app (Q0180, step 2; apps/android, and apps/iphone, Q0310): a window onto this Qixi that says so in its browser's name. It opens
 * `APP_OPENS` in the phone's own browser instead, as Google refuses its sign-in inside an app, and comes back by
 * `APP_SCHEME`. A link to `APP_SERVER` in its page opens its own screen for choosing another server.
 */
export const APP_SHELL = "\\bQixiApp/\\d";
export const APP_ID = "app.qixi.mobile";
export const APP_OPENS = "/sign-in/app";
export const APP_BACK = "/sign-in/app-back";
/** The title of the pages that say the server is away (apps/qixi away.ts): the app then shows its own, with Change server. */
export const APP_AWAY = "Qixi can't be reached";
export const APP_SERVER = `${APP_ID}://server`;

/** A tap on it asks the phone for an icon on the home screen. An app from before does nothing with it, so it isn't shown there. */
export const APP_ICON = `${APP_ID}://icon`;
export const APP_ICON_FROM = "\\bQixiApp/([2-9]|\\d\\d)";

/** The name of this browser as the patterns want it. */
export const browserName = (n: { userAgent: string; maxTouchPoints?: number }): string => n.userAgent + ((n.maxTouchPoints ?? 0) > 1 ? " touch" : "");
export const appWay = (browser: string): string => APP_WAYS.find(([p]) => new RegExp(p).test(browser))![1];
