// This script, inlined after kit.js (#51, #1488; designs/architecture/sandbox.md, “One turn per click, from the
// browser’s snapshot alone”), implements postbox.send, rejecting payloads past eventBytes (shared/limits.mjs) before
// posting and matching replies by its own seq ids.
(function () {
  const init = JSON.parse(document.querySelector('script[data-init]')?.dataset.init || '{}');
  const pending = new Map();
  let seq = 0;
  addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== parent || m?.__pb !== 1 || m.type !== 'reply' || !pending.has(m.id)) return;
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error));
    else p.resolve(m.result);
  });
  // includeUserActivation: the browser attaches this frame’s own click or key press state to the message, which
  // is how Postbox knows a send came from the person using the app (the app can’t set it itself).
  const call = (payload) =>
    new Promise((resolve, reject) => {
      const id = `send-${++seq}`;
      pending.set(id, { resolve, reject });
      parent.postMessage(Object.assign({ __pb: 1, appId: init.appId, version: init.version, type: 'event', id }, payload), {
        targetOrigin: '*',
        includeUserActivation: true,
      });
    });
  window.postbox.send = (action, values, summary) => {
    if (init.check) return Promise.resolve({ ok: true, skipped: true });
    const v = Object.assign({}, values || {});
    if (summary) v.summary = summary;
    // Too large for one event: say so inside the app, before anything is posted, rather than lose it (#50).
    const max = init.limits?.eventBytes;
    let size = 0;
    try {
      size = JSON.stringify(v).length;
    } catch {
      // Not plain JSON: Postbox refuses it, and says so.
    }
    if (max && size > max) {
      const kb = (n) => `${Math.ceil(n / 1024).toLocaleString('en-US')} KB`;
      return Promise.reject(
        new Error(
          `postbox.send: these values are ${kb(size)} as JSON, larger than the ${kb(max)} one event can carry, so nothing was sent. Send ids instead, and look the items up from them.`,
        ),
      );
    }
    return call({ action, values: v });
  };
})();
