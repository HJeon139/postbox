// An app’s saved state (postbox.saveState) on its way to the server, the latest once it has settled for 400 ms.

import { api } from './client.mjs';

const pendingState = new Map();
/** @param {string} appId @param {unknown} state */
export function saveState(appId, state) {
  clearTimeout(pendingState.get(appId));
  pendingState.set(
    appId,
    setTimeout(() => api(`/api/apps/${encodeURIComponent(appId)}/state`, { state }).catch(() => {}), 400),
  );
}
