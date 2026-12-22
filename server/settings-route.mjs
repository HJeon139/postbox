// The page’s settings (PUT /api/settings): what the person chose that holds for all of Postbox, such as light or dark.

/**
 * Saves the settings a request names, and answers with all of them.
 * @param {any} store @param {any} body
 */
export function saveSettings(store, body) {
  const patch = {};
  if ('theme' in body) patch.theme = ['system', 'light', 'dark'].includes(body.theme) ? body.theme : 'system';
  store.emit('settings', patch);
  return store.state.settings;
}
