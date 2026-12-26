// This helper holds chosen stream events so a spec can make an event arrive after an HTTP answer on every run (#887,
// #926, #2725), stripping a stale lastEventId on release so later events don’t make client.mjs drop it as already seen.

/**
 * Has the page hold back each `thread` event for a topic thread while holding, then hand them to the page in order on
 * release, numberless, so the events that came after them don’t make the page drop them as already seen.
 * @param {import('@playwright/test').Page} page
 */
export const holdTopics = (page) => holdThreads(page, ['topic']);

/**
 * The same for threads of any of these kinds: `thread` for a conversation, `topic`, `side`.
 * @param {import('@playwright/test').Page} page
 * @param {string[]} kinds
 */
export async function holdThreads(page, kinds) {
  await page.addInitScript((kinds) => {
    const held = [];
    const hold = { on: true, count: () => held.length };
    hold.release = () => {
      hold.on = false;
      for (const deliver of held.splice(0)) deliver();
    };
    Object.assign(window, { heldTopics: hold });
    const add = EventSource.prototype.addEventListener;
    EventSource.prototype.addEventListener = function (type, fn, options) {
      if (type !== 'thread') return add.call(this, type, fn, options);
      const late = (e) => {
        if (hold.on && kinds.includes(JSON.parse(e.data).kind)) held.push(() => fn({ data: e.data, lastEventId: '' }));
        else fn(e);
      };
      return add.call(this, type, late, options);
    };
  }, kinds);
}
/** How many events the page holds. @param {import('@playwright/test').Page} page */
export const heldCount = (page) => page.evaluate(() => /** @type {any} */ (window).heldTopics.count());
/** Lets the held events go, in order. @param {import('@playwright/test').Page} page */
export const release = (page) => page.evaluate(() => /** @type {any} */ (window).heldTopics.release());

/**
 * Wraps EventSource.prototype.addEventListener so a test can hold and release stream events by type deterministically:
 * delivers a held event with its original lastEventId when it still advances client.seq, or numberless (`''`) when a
 * later event already passed it so hear() applies it instead of dropping it (#2725).
 * @param {import('@playwright/test').Page} page
 */
export async function holdStreamEvents(page) {
  await page.addInitScript(() => {
    const orig = EventSource.prototype.addEventListener;
    const held = new Map();
    const holding = new Set();
    let seenSeq = 0;
    const ctl = {
      hold: (/** @type {string} */ type) => holding.add(type),
      count: (/** @type {string} */ type) => held.get(type)?.length ?? 0,
      release: (/** @type {string} */ type) => {
        holding.delete(type);
        const q = held.get(type);
        if (!q) return;
        held.delete(type);
        for (const one of q) deliver(one);
      },
      first: (/** @type {string} */ type) => {
        const one = held.get(type)?.shift();
        if (one) deliver(one);
      },
    };
    /** @param {any[]} held  one held event: its stream, its listener, its data and its number */
    const deliver = ([es, fn, data, lastEventId]) => {
      const seq = Number(lastEventId);
      const id = seq > seenSeq ? lastEventId : '';
      if (seq > seenSeq) seenSeq = seq;
      fn.call(es, { data, lastEventId: id });
    };
    Object.assign(window, { heldStreamEvents: ctl });
    EventSource.prototype.addEventListener = function (type, fn, opts) {
      if (typeof fn !== 'function') return orig.call(this, type, fn, opts);
      return orig.call(
        this,
        type,
        function (ev) {
          const msg = /** @type {MessageEvent} */ (ev);
          const seq = Number(msg.lastEventId);
          if (!holding.has(type)) {
            if (seq > seenSeq) seenSeq = seq;
            return fn.call(this, ev);
          }
          if (!held.has(type)) held.set(type, []);
          held.get(type).push([this, fn, msg.data, msg.lastEventId]);
        },
        opts,
      );
    };
  });
}
/** Starts holding stream events of one type. @param {import('@playwright/test').Page} page @param {string} type */
export const holdEvent = (page, type) => page.evaluate((t) => /** @type {any} */ (window).heldStreamEvents.hold(t), type);
/** How many events of one type are held. @param {import('@playwright/test').Page} page @param {string} type */
export const heldEventCount = (page, type) => page.evaluate((t) => /** @type {any} */ (window).heldStreamEvents.count(t), type);
/** Delivers held events of one type in order, stripping lastEventId if overtaken. @param {import('@playwright/test').Page} page @param {string} type */
export const releaseEvent = (page, type) => page.evaluate((t) => /** @type {any} */ (window).heldStreamEvents.release(t), type);
/** Delivers the first held event of one type, and goes on holding the rest. @param {import('@playwright/test').Page} page @param {string} type */
export const releaseFirst = (page, type) => page.evaluate((t) => /** @type {any} */ (window).heldStreamEvents.first(t), type);
