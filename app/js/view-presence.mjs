import { theme } from './sandbox-libs.mjs';
import { route } from './ui.mjs';

// Tell the server which thread is open, so finished replies there don’t count as unread.
let viewTimer = 0;
export function reportView(threadId, conversationOf) {
  clearInterval(viewTimer);
  const ping = () => {
    if (document.visibilityState !== 'visible' || route().threadId !== threadId) return;
    // With the window’s size and theme, and how wide the conversation is beside the rail and any pane, which view_app
    // renders apps at (#95).
    const conversation = conversationOf();
    const column = conversation?.isConnected ? conversation.clientWidth : undefined;
    const at = JSON.stringify({ width: innerWidth, height: innerHeight, column, theme: theme() });
    fetch(`/api/threads/${threadId}/view`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: at }).catch(() => {});
    // A thread open in the panel is being read too.
    const side = route().sideId;
    if (side) fetch(`/api/threads/${side}/view`, { method: 'POST' }).catch(() => {});
  };
  ping();
  viewTimer = window.setInterval(ping, 10000);
}
