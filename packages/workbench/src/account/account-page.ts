import { lazyPanel } from "../lazy-panel.tsx";

/** The page's code comes when it first opens. */
export const AccountPage = lazyPanel(() => import("./Account.tsx"), "AccountPage");
