/**
 * Chat commands and questions asked for from elsewhere in the app (D0137, D0158): the shared queue
 * (@qixi/workbench, batch 9, D0227), with Zhinü's way of bringing the chat up.
 */
import { setChatOpener } from "@qixi/workbench";

export { askInChat, askQueue, chatQueue, runInChat } from "@qixi/workbench";

setChatOpener(() => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "chat" })));
