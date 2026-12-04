// A press guards its place (#2102’s review). A press redraws the page: the composer’s Send becomes Stop, Stop becomes
// the next agent’s Stop, the next queued message’s Send now slides up, a host card’s Resume moves to where Dismiss was.
// A second press at the same point, a moment later, then landed on a control the person hadn’t seen, and fired it. So
// after a press that changed something on the server, the first press of the pointer at that point on a control that
// came there since does nothing, and the one after it is the person’s, who has seen it. Moving the pointer ends the
// guard at once, and so does an edit: a field changed between two presses is the person at work on the page, and the
// press after it is meant (Save profile, a field cleared, Save profile again: profile.spec.mjs).
//
// Only after a press that wrote: a button that opens a menu or a dialog under the pointer changes nothing until its
// next press, and that press is the point of it. And only for the pointer: the keyboard’s focus moves where a design
// puts it, and Enter there is deliberate.

/** How near a press is to the last one to be at its place, in px: a hand at rest moves a pointer this much. */
const SAME_PX = 6;
/**
 * How long after a press, or after what it changed reached the page, its place is guarded: longer than the gap between
 * the two presses of a double click, short enough that a control you waited for takes your press.
 */
export const GUARD_MS = 700;

/** A control’s name as the person reads it. @param {Element} c */
const nameOf = (c) => (c.getAttribute('aria-label') ?? c.textContent ?? '').trim();

/**
 * The last press of the pointer on a control: where, on which control under which name, and, once it has changed
 * something (armed), when the guard on its place began.
 * @type {{ x: number, y: number, control: Element, name: string, toggle: boolean, at: number, armed: boolean } | null}
 */
let last = null;

/**
 * Whether this click is on a control that came under the last press’s place since it wrote: another control, or the
 * same one under another name, at the same point, while the guard lasts. Either way this press is the last one from
 * now on, so the press after a guarded one goes through. @param {MouseEvent} e @param {Element} control
 */
export function sliddenUnder(e, control) {
  // A click the keyboard made (Enter or Space on what has focus), or a script, has no place: it isn’t guarded.
  if (e.detail === 0) return false;
  const name = nameOf(control);
  const toggle = control.hasAttribute('aria-pressed');
  const was = last;
  last = { x: e.clientX, y: e.clientY, control, name, toggle, at: performance.now(), armed: false };
  if (!was?.armed || performance.now() - was.at > GUARD_MS) return false;
  if (Math.hypot(e.clientX - was.x, e.clientY - was.y) > SAME_PX) return false;
  // A toggle drawn again in its other state (aria-pressed, as a reaction is) is the control that was pressed, under a
  // name that says its state: pressing it again takes the first press back, which is what a second press there means.
  if (was.toggle && toggle) return false;
  return was.control !== control || was.name !== name;
}

/**
 * A press changed something, or what it changed has reached the page (its write went, its write was answered, its
 * control was drawn as another): the guard on its place runs from now, since now is when another control comes under
 * the pointer. @param {Element} control  the control that was pressed
 */
export function changedUnder(control) {
  if (last?.control !== control) return;
  last.armed = true;
  last.at = performance.now();
}

/**
 * Names a control that is drawn as one button or another where it stands, as the composer’s Send and Stop are. Under a
 * new name its place is guarded from now, so a second press of Send doesn’t stop the reply it started, nor one of Stop
 * the next agent. @param {Element} control @param {string} label
 */
export function renamed(control, label) {
  if (control.getAttribute('aria-label') !== label) changedUnder(control);
  control.setAttribute('aria-label', label);
}

// The pointer moved away: the person is looking at what they press next.
addEventListener(
  'pointermove',
  (e) => {
    if (last && Math.hypot(e.clientX - last.x, e.clientY - last.y) > SAME_PX) last = null;
  },
  { capture: true, passive: true },
);

// An edit since the press: the next press follows what the person just wrote, not the press before it.
addEventListener(
  'input',
  () => {
    last = null;
  },
  { capture: true, passive: true },
);
