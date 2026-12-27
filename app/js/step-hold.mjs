// One step at a time per thing it acts on, whichever confirm or press starts it: a host’s install, removal, takeover,
// retry or reconnect (#2808, #2835), a project’s delete (#2835). The step’s action is held while it’s on its way, and
// every other control of the same thing, a confirm’s action or a host card’s Retry now, on screen already or drawn
// meanwhile, waits for it. A control looks held exactly while a press of it sends nothing.

import { afterPress } from './press-once.mjs';

/**
 * Each step on its way, by what it acts on: a host’s id, or `project:` and a project’s id. What its controls say
 * meanwhile, if it says anything of its own; the control that started it; and the others it holds, each with what it
 * said before. The page’s, not one confirm’s or one Settings’, so a confirm opened again, after Escape or with Settings
 * closed and opened again, finds it.
 * @type {Map<string, { text: string | undefined, go: HTMLElement, waiting: Map<HTMLElement, Node[]> }>}
 */
const steps = new Map();

/** Holds another control of the step’s thing, saying what the step says, if anything. @param {any} step @param {HTMLElement} el */
const park = (step, el) => {
  step.waiting.set(el, [...el.childNodes]);
  el.setAttribute('aria-disabled', 'true');
  if (step.text) el.textContent = step.text;
};

/**
 * Turns a control on once nothing holds it: no step on its thing, and no press of it still waiting on its write
 * (press-once.mjs), as after a retry answered before the stream brings its change. @param {HTMLElement} el
 */
const turnOn = (el) =>
  afterPress(el, () => {
    if (!steps.has(el.dataset.step ?? '')) el.removeAttribute('aria-disabled');
  });

/**
 * Holds the control that starts a step while the step is on its way, however long it takes: with aria-disabled, as
 * press-once.mjs holds a pressed control, never `disabled`, so focus stays on it. The same thing’s controls on screen
 * wait too. Says whether the step starts: not while one on the same thing is on its way, or the control is held
 * already. The step’s end calls ended().
 * @param {string} key  what it acts on, as steps names it @param {HTMLElement} go
 * @param {string} [text]  what it says meanwhile; without it, its own words
 */
export const hold = (key, go, text) => {
  if (steps.has(key) || go.getAttribute('aria-disabled') === 'true') return false;
  const step = { text, go, waiting: new Map() };
  steps.set(key, step);
  go.setAttribute('aria-disabled', 'true');
  if (text) go.textContent = text;
  for (const el of document.querySelectorAll(`[data-step="${CSS.escape(key)}"]`)) {
    if (el !== go && el instanceof HTMLElement) park(step, el);
  }
  return true;
};

/**
 * A control that starts a step, as it’s drawn, marked with what it acts on so a step started later finds it: while a
 * step on the same thing is on its way, held as that step’s control is, saying what the step is doing, or its own
 * words if the step says nothing of its own, until it ends.
 * @param {string} key @param {HTMLElement} go @returns {HTMLElement}
 */
export const waitForStep = (key, go) => {
  go.dataset.step = key;
  const step = steps.get(key);
  if (!step) return go;
  // Those drawn over since, so a step that never answers keeps none of a card drawn again and again.
  for (const el of step.waiting.keys()) if (!el.isConnected) step.waiting.delete(el);
  park(step, go);
  return go;
};

/** The step has ended: its controls are on again, in the words they had, each once press-once lets it go. @param {string} key */
export const ended = (key) => {
  const step = steps.get(key);
  if (!step) return;
  steps.delete(key);
  turnOn(step.go);
  for (const [el, was] of step.waiting) {
    el.replaceChildren(...was);
    turnOn(el);
  }
};

/** Whether this control started the step on its thing that’s on its way. @param {string} key @param {HTMLElement} el */
export const started = (key, el) => steps.get(key)?.go === el;

/** Turns a confirm’s action on again, saying what it does now. @param {HTMLElement} go @param {string} text */
export const free = (go, text) => {
  go.textContent = text;
  turnOn(go);
};
