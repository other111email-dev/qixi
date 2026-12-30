/**
 * "Get the app" (Qixi Q0180): Qixi on this device as an app, without the browser's bars. A button where the browser can
 * install; else its own way, in words (`appWay`, as on the sign-in page). Nothing at all where Qixi runs as an app already.
 */
import { APP_ICON, APP_ICON_FROM, APP_IPHONE, APP_SERVER, APP_SHELL, appWay, browserName } from "@zhinu/core/get-app";
import { useState, useSyncExternalStore } from "react";

/** Chrome's and Edge's event (developer.chrome.com, "beforeinstallprompt"). index.html keeps it, as it comes before this code has loaded. */
interface InstallAsk extends Event { prompt(): Promise<{ outcome: "accepted" | "dismissed" }> }
const w = globalThis as { __qixiInstall?: InstallAsk | undefined };

const APP = "(display-mode: standalone)";
/** In the Android app, which can also open another Qixi server. */
const isShell = (): boolean => new RegExp(APP_SHELL).test(navigator.userAgent);
/** Already an app: installed, or the desktop one. */
const isApp = (): boolean => isShell() || window.matchMedia(APP).matches || (navigator as { standalone?: boolean }).standalone === true || /\bElectron\//.test(navigator.userAgent);
const state = (): "app" | "asks" | "words" => (isApp() ? "app" : w.__qixiInstall ? "asks" : "words");
const subscribe = (f: () => void) => {
  const m = window.matchMedia(APP);
  window.addEventListener("qixi-install", f); // from index.html
  m.addEventListener("change", f);
  return () => (window.removeEventListener("qixi-install", f), m.removeEventListener("change", f));
};

/** `chip`: in a phone's menu, where the words come under it when asked for. */
export function GetApp({ chip }: { chip?: boolean }) {
  const is = useSyncExternalStore(subscribe, state, () => "app" as const), [open, setOpen] = useState(false);
  if (is === "app") return isShell() && !chip ? <p className="about-app">This app opens {location.host}. <a href={APP_SERVER}>Change server</a>{new RegExp(APP_ICON_FROM).test(navigator.userAgent) && <> · <a href={APP_ICON}>Icon on home screen</a></>}</p> : null;
  const install = () => {
    const ask = w.__qixiInstall!;
    w.__qixiInstall = undefined; // it works once
    void ask.prompt().finally(() => window.dispatchEvent(new Event("qixi-install")));
  };
  const name = browserName(navigator), iphone = new RegExp(APP_IPHONE).test(name);
  const words = <>{appWay(name)}{iphone && " Do it while you are signed in here: then the app is signed in too."}</>;
  if (chip) {
    return (
      <>
        <button type="button" className={`chip${open ? " on" : ""}`} {...(is === "asks" ? { onClick: install } : { "aria-expanded": open, onClick: () => setOpen(!open) })}>Get the app</button>
        {open && is === "words" && <p role="status">{words}</p>}
      </>
    );
  }
  return (
    <div className="about-app" role="group" aria-label="Get the app">
      <p><strong>Get the app.</strong> Qixi with its own icon and without the browser's bars. {is === "words" && words}</p>
      {is === "asks" && <p><button type="button" className="mini" onClick={install}>Install Qixi</button></p>}
    </div>
  );
}
