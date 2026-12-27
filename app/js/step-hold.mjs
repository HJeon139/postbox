// One step at a time per thing it acts on, whichever confirm or press starts it: a host’s install, removal, takeover,
// retry or reconnect (#2808, #2835), a project’s delete (#2835). The step’s action is held while it’s on its way, and
// a control of the same thing drawn meanwhile, a confirm’s action or a host card’s Retry now, waits for it.

/**
 * Each step on its way, by what it acts on: a host’s id, or `project:` and a project’s id. What its control says
 * meanwhile, if it says anything of its own, and the controls drawn since, each with what it said as it was drawn.
 * The page’s, not one confirm’s or one Settings’, so a confirm opened again, after Escape or with Settings closed and
 * opened again, finds it.
 * @type {Map<string, { text: string | undefined, waiting: Map<HTMLElement, Node[]> }>}
 */
const steps = new Map();

/**
 * Holds the control that starts a step while the step is on its way, however long it takes: with aria-disabled, as
 * press-once.mjs holds a pressed control, never `disabled`, so focus stays on it. Says whether the step starts: not
 * while one on the same thing is on its way, or the control is held already. The step’s end calls ended().
 * @param {string} key  what it acts on, as steps names it @param {HTMLElement} go
 * @param {string} [text]  what it says meanwhile; without it, its own words
 */
export const hold = (key, go, text) => {
  if (steps.has(key) || go.getAttribute('aria-disabled') === 'true') return false;
  steps.set(key, { text, waiting: new Map() });
  go.setAttribute('aria-disabled', 'true');
  if (text) go.textContent = text;
  return true;
};

/**
 * A control that starts a step, as it’s drawn: while a step on the same thing is on its way, held as that step’s
 * control is, saying what the step is doing, or its own words if the step says nothing of its own, until it ends.
 * @param {string} key @param {HTMLElement} go @returns {HTMLElement}
 */
export const waitForStep = (key, go) => {
  const step = steps.get(key);
  if (!step) return go;
  step.waiting.set(go, [...go.childNodes]);
  go.setAttribute('aria-disabled', 'true');
  if (step.text) go.textContent = step.text;
  return go;
};

/** The step has ended: the controls drawn meanwhile are on again, as they were drawn. @param {string} key */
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
