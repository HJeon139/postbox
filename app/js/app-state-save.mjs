// An app’s saved state (postbox.saveState) on its way to the server, the latest once it has settled for 400 ms.

import { api } from './client.mjs';

const pendingState = new Map();
/** Each app’s latest state the server hasn’t answered for: on its way, or refused. @type {Map<string, { state: unknown, refused: boolean }>} */
const unsaved = new Map();

/** @param {string} appId @param {unknown} state */
export function saveState(appId, state) {
  const latest = { state, refused: false };
  unsaved.set(appId, latest);
  clearTimeout(pendingState.get(appId));
  pendingState.set(
    appId,
    setTimeout(
      () =>
        api(`/api/apps/${encodeURIComponent(appId)}/state`, { state }).then(
          () => unsaved.get(appId) === latest && unsaved.delete(appId),
          () => (latest.refused = true),
        ),
      400,
    ),
  );
}

/** Whether an app’s state would go with the page: one on its way, or one refused that its app, still on the page, holds. */
export const unsavedApps = () =>
  [...unsaved].some(([appId, { refused }]) => !refused || Boolean(document.querySelector(`.app-body[data-app-id="${CSS.escape(appId)}"] iframe`)));
