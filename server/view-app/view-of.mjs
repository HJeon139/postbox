// Each running Postbox’s view_app state (server/view-app/view-app.mjs’s ViewApp), kept beside its Runtime, which is
// at its length ceiling. A module of its own, so view-app.mjs and consent.mjs can both reach it without importing each
// other.

/** @type {WeakMap<object, import('./view-app.mjs').ViewApp>} */
const views = new WeakMap();

/** Gives a Runtime its ViewApp (server/index.mjs). @param {object} rt @param {import('./view-app.mjs').ViewApp} view */
export function attachViewApp(rt, view) {
  views.set(rt, view);
  return view;
}

/**
 * The Runtime’s ViewApp. With ifAny, null for one that has none, as a test’s. @template {boolean} [T=false]
 * @param {object} rt @param {{ ifAny?: T }} [o] @returns {T extends true ? import('./view-app.mjs').ViewApp | null : import('./view-app.mjs').ViewApp}
 */
export function viewOf(rt, { ifAny } = {}) {
  const v = views.get(rt);
  if (!v && ifAny) return /** @type {any} */ (null);
  if (!v) throw new Error('view_app isn’t set up in this Postbox.');
  return /** @type {any} */ (v);
}
