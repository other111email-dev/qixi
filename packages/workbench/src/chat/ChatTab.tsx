/**
 * The chat window's title tab (batch 24 item 3, Zhinü D0446): ☰ and the chat's title in the window's purple bar, so the
 * chat has no white row of its own under it (Ben, 2026-12-02: "in the white portion, 'Chat is redundant', then move
 * hamburger to the purple top portion"). The title is the chat's own name once it has one, else "Chat", then what it
 * is working on (the open design or item, D0447). Drawn by `WindowTab` for the panel with id `CHAT_PANEL`; the markup
 * is dockview's default tab's (`.dv-default-tab`), and ☰ uses the bar's button look (`.dock-actions`).
 */
import { useEffect, useSyncExternalStore } from "react";
import type { IDockviewPanelHeaderProps } from "dockview-react";
import { usePhoneLayout } from "../shell/narrow.ts";
import { chatBar } from "./chat-bar.ts";

let tabsUp = 0;

export function ChatTab({ api, hideClose }: IDockviewPanelHeaderProps & { hideClose: boolean }) {
  const bar = useSyncExternalStore(chatBar.subscribe, chatBar.get);
  // While a tab is up, ☰ is here and not in the chat's own head. Counted (review fix 6): dockview can mount the new tab
  // before the old one unmounts, and the old one's clean-up must not take ☰ out of the bar.
  // On a phone the window has no title (Q0126): the chat shows ☰ itself. A popped-out one has its title.
  const narrow = usePhoneLayout() && api.location.type !== "popout";
  useEffect(() => {
    if (narrow) return;
    tabsUp++;
    chatBar.set({ inBar: true, tabMounts: (chatBar.get().tabMounts ?? 0) + 1 });
    return () => {
      tabsUp--;
      chatBar.set({ inBar: tabsUp > 0 });
    };
  }, [narrow]);
  const title = bar.room || bar.title || "Chat";
  return (
    <div className="dv-default-tab chat-tab" title={bar.readers ? `${title} (${bar.readers})` : title}>
      {bar.hasList && (
        <span className="dock-actions chat-tab-actions">
          <button
            type="button"
            className="chat-chats-button"
            aria-label="Chats"
            aria-expanded={bar.listOpen}
            aria-pressed={bar.listOpen}
            title={bar.news && !bar.listOpen ? "Your chats, and something new in the shared rooms" : bar.listOpen ? "Hide your chats" : "Your chats: reopen, rename, delete, search"}
            // Not a drag of the window by its tab, and the click stays with the button.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              chatBar.toggle?.();
            }}
          >
            ☰{bar.news && <span className="room-new" data-testid="rooms-new" />}
          </button>
        </span>
      )}
      <span className="dv-default-tab-content">
        {title}{bar.readers && <> <span className="chat-tab-where">{bar.readers}</span></>}
      </span>
      {!hideClose && (
        <button type="button" className="dv-default-tab-action" aria-label="Close tab" onPointerDown={(e) => e.preventDefault()} onClick={(e) => { e.preventDefault(); api.close(); }}>
          ×
        </button>
      )}
    </div>
  );
}
