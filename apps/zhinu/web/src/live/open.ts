/** Open the Plot that follows the live run (D0530); small, so the Code window can call it without loading the Plot. */
import { openTab } from "../workbench/tabs.ts";
export const openLivePlot = () => openTab({ tab: "plot", title: "Plot: live run", follow: true });
