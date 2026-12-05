// The rules of app/js/press-still.mjs, each tried in the page in one task, so no clock is in it (#2102’s review):
// what ends a hold, what keeps it, what never starts one, and the empty place a held control leaves.

/** What ends a hold, what keeps it, and what never starts one. @param {import('@playwright/test').Page} page */
const endsAndKeeps = (page) =>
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
    hold();
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    out.aKeyEndsIt = !m.still('k');
    hold();
    document.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'touch' }));
    out.aFingerLiftingKeepsIt = m.still('k');
    dispatchEvent(new Event('blur'));
    return out;
  });

/** The bounds of each hold, and the empty place a held control leaves. @param {import('@playwright/test').Page} page */
const boundsAndPlace = (page) =>
  page.evaluate(async () => {
    const m = await import('/app/js/press-still.mjs');
    const press = (x = 100, y = 100, detail = 1) => /** @type {any} */ ({ detail, clientX: x, clientY: y });
    let redrawn = 0;
    const hold = (key = 'k') => m.holdStill(press(), key, () => redrawn++);
    const out = {};
    // The bounds: about a second for an empty place, 100 ms for the composer’s Send (pressing), and a press again on
    // the place held doesn’t start its bound again.
    hold('slotted');
    out.slotBound = Math.round(m.heldUntil('slotted') - performance.now()) > m.SEND_MS && m.SLOT_MS === 1000;
    const first = m.heldUntil('slotted');
    hold('slotted');
    out.againDoesntRestartIt = m.heldUntil('slotted') === first;
    dispatchEvent(new Event('blur'));
    const button = document.createElement('button');
    m.pressing(
      button,
      () => {},
      () => {},
      () => true,
    )(press());
    const left = m.heldUntil(button) - performance.now();
    out.sendBound = m.SEND_MS === 100 && left > 0 && left <= 100;
    dispatchEvent(new Event('blur'));
    m.pressing(
      button,
      () => {},
      () => {},
      () => false,
    )(press());
    out.nothingToSendHoldsNothing = !m.still(button);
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

/** Runs each rule in the page and says whether it held. @param {import('@playwright/test').Page} page */
export const holdRules = async (page) => ({ ...(await endsAndKeeps(page)), ...(await boundsAndPlace(page)) });
