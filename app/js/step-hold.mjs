// One step at a time per thing it acts on, whichever confirm or press starts it: a host’s install, removal or takeover
// (#2808), a project’s delete (#2835). The step’s action is held while it’s on its way, and a confirm of the same
// thing opened meanwhile waits for it.

/**
 * Each step on its way, by what it acts on: a host’s id, or `project:` and a project’s id. What its action says
 * meanwhile, and the actions of the confirms opened since, each with what it said as it was drawn. The page’s, not
 * one confirm’s or one Settings’, so a confirm opened again, after Escape or with Settings closed and opened again,
 * finds it.
 * @type {Map<string, { text: string, waiting: Map<HTMLElement, Node[]> }>}
 */
const steps = new Map();

/**
 * Holds a confirm’s action while its step is on its way, however long it takes: with aria-disabled, as press-once.mjs
 * holds a pressed control, never `disabled`, so focus stays on it. Says whether the step starts: not while one on the
 * same thing is on its way, or the action is held already. The step’s end calls ended().
 * @param {string} key  what it acts on, as steps names it @param {HTMLElement} go @param {string} text  what it says meanwhile
 */
export const hold = (key, go, text) => {
  if (steps.has(key) || go.getAttribute('aria-disabled') === 'true') return false;
  steps.set(key, { text, waiting: new Map() });
  go.setAttribute('aria-disabled', 'true');
  go.textContent = text;
  return true;
};

/**
 * A confirm’s action as it’s drawn: while a step on the same thing is on its way, held as that step’s action is,
 * saying what the step is doing, until it ends. @param {string} key @param {HTMLElement} go @returns {HTMLElement}
 */
export const waitForStep = (key, go) => {
  const step = steps.get(key);
  if (!step) return go;
  step.waiting.set(go, [...go.childNodes]);
  go.setAttribute('aria-disabled', 'true');
  go.textContent = step.text;
  return go;
};

/** The step has ended: the actions of the confirms opened meanwhile are on again, as they were drawn. @param {string} key */
export const ended = (key) => {
  const step = steps.get(key);
  steps.delete(key);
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
