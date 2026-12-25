// This script is inlined after kit.js (#1480; designs/architecture/sandbox.md, “No popups; links through the bridge”).
// A click on a web link goes to Postbox with the click’s activation, and Postbox opens it outside the frame. A link to
// a place on the app’s own page, or one relative to it, stays in the frame.
(function () {
  const init = JSON.parse(document.querySelector('script[data-init]')?.dataset.init || '{}');
  addEventListener('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (!a || e.defaultPrevented || !/^https?:/i.test(a.href) || new URL(a.href).host === location.host) return;
    e.preventDefault();
    parent.postMessage(
      { __pb: 1, appId: init.appId, version: init.version, type: 'open', url: a.href },
      { targetOrigin: '*', includeUserActivation: true },
    );
  });
})();
