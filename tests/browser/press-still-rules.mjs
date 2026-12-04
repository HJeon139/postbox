// The rules of app/js/press-still.mjs, each tried in the page in one task, so no clock is in it (#2102’s review):
// what ends a hold, what keeps it, what never starts one, and the empty place a held control leaves.

/** Runs each rule in the page and says whether it held. @param {import('@playwright/test').Page} page */
export const holdRules = (page) =>
  page.evaluate(async () => {
    const m = await import('/app/js/press-still.mjs');
    const press = (x = 100, y = 100, detail = 1) => /** @type {any} */ ({ detail, clientX: x, clientY: y });
    const pointer = (type, x, y) => dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true }));
    let redrawn = 0;
    const hold = (key = 'k') => m.holdStill(press(), key, () => redrawn++);
    const out = {};
    hold();
    out.held = m.still('k');
    hold();
    out.againKeepsIt = m.still('k') && redrawn === 0;
    pointer('pointermove', 103, 103);
    out.aSmallMoveKeepsIt = m.still('k');
    pointer('pointermove', 100, 100);
    out.aMoveOfNoneKeepsIt = m.still('k');
    pointer('pointermove', 110, 100);
    out.aMoveAwayEndsIt = !m.still('k') && redrawn === 1;
    hold();
    pointer('pointerdown', 300, 300);
    out.aPressElsewhereEndsIt = !m.still('k');
    hold();
    pointer('pointerdown', 101, 101);
    out.aPressThereKeepsIt = m.still('k');
    document.dispatchEvent(new PointerEvent('pointerleave'));
    out.leavingThePageEndsIt = !m.still('k');
    hold();
    dispatchEvent(new Event('blur'));
    out.losingTheWindowEndsIt = !m.still('k');
    hold('one');
    hold('two');
    out.anotherPlaceLetsTheLastGo = !m.still('one') && m.still('two');
    dispatchEvent(new Event('blur'));
    m.holdStill(press(100, 100, 0), 'keys');
    out.theKeyboardHoldsNothing = !m.still('keys');
    // The empty place: as wide as the button it stands for, nothing to see, and nothing read out.
    hold('slot');
    const empty = m.slot('slot', 'btn.sm.ghost', 'Dismiss');
    const real = Object.assign(document.createElement('button'), { className: 'btn sm ghost', textContent: 'Dismiss' });
    document.body.append(empty, real);
    out.slot = [getComputedStyle(empty).visibility, empty.getAttribute('aria-hidden'), Math.abs(empty.offsetWidth - real.offsetWidth) <= 1];
    out.noSlotUnheld = m.slot('other', 'btn', 'x') === null;
    dispatchEvent(new Event('blur'));
    out.slotGoesWithTheHold = !empty.isConnected;
    real.remove();
    return out;
  });
