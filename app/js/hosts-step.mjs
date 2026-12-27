// A host’s step from the Hosts tab’s confirms (app/js/hosts-confirm.mjs): Install, Remove or Take over, held while
// it’s on its way, and where focus and a refusal go once it ends. One step per host at a time, whichever confirm or
// press starts it (#2808): a confirm of the host opened while one is on its way waits for it.

import { toast } from './ui.mjs';

/**
 * Each host’s step on its way, by host id: what its action says meanwhile, and the actions of the host’s confirms
 * opened since, each with what it said as it was drawn. The page’s, not one confirm’s or one Settings’, so a confirm
 * opened again, after Escape or with Settings closed and opened again, finds it.
 * @type {Map<string, { text: string, waiting: Map<HTMLElement, Node[]> }>}
 */
const steps = new Map();

/**
 * Holds a confirm’s action while its step is on its way, however long it takes: with aria-disabled, as press-once.mjs
 * holds a pressed control, never `disabled`, so focus stays on it. Says whether the step starts: not while one of
 * the host’s is on its way, or the action is held already. The step’s end calls ended().
 * @param {string} id  the host’s @param {HTMLElement} go @param {string} text  what it says meanwhile
 */
export const hold = (id, go, text) => {
  if (steps.has(id) || go.getAttribute('aria-disabled') === 'true') return false;
  steps.set(id, { text, waiting: new Map() });
  go.setAttribute('aria-disabled', 'true');
  go.textContent = text;
  return true;
};

/**
 * A confirm’s action as it’s drawn: while a step of its host is on its way, held as that step’s action is, saying what
 * the step is doing, until it ends. @param {string} id  the host’s @param {HTMLElement} go @returns {HTMLElement}
 */
export const waitForStep = (id, go) => {
  const step = steps.get(id);
  if (!step) return go;
  step.waiting.set(go, [...go.childNodes]);
  go.setAttribute('aria-disabled', 'true');
  go.textContent = step.text;
  return go;
};

/** The host’s step has ended: the actions of its confirms opened meanwhile are on again, as they were drawn. @param {string} id */
export const ended = (id) => {
  const step = steps.get(id);
  steps.delete(id);
  for (const [go, was] of step?.waiting ?? []) {
    go.removeAttribute('aria-disabled');
    go.replaceChildren(...was);
  }
};

/** Turns a confirm’s action on again, saying what it does now. @param {HTMLElement} go @param {string} text */
export const free = (go, text) => {
  go.removeAttribute('aria-disabled');
  go.textContent = text;
};

/**
 * A step’s refusal after its confirm was closed, Escape while it was on its way: a toast naming the host, as #2794’s
 * rule puts a refusal whose form has gone. @param {string} title @param {any} e
 */
export const refusedClosed = (title, e) => toast({ title, text: [e.message, e.next].filter(Boolean).join(' '), level: 'blocking' });

/** Focuses the list’s +, where the next host is added: the place left once a host’s card has gone. */
export const focusNew = () => document.getElementById('ho-new')?.focus();

/**
 * After a step succeeds: closes its confirm if it’s still open, which puts focus back on what opened it. Closed
 * before, with Escape, focus stays where the person put it, unless it fell to the page, what opened the confirm gone
 * with the host’s card. @param {HTMLElement} go @param {() => void} close
 */
export const doneWith = (go, close) => {
  if (go.isConnected) close();
  const at = document.activeElement;
  if (!at || at === document.body) focusNew();
};
