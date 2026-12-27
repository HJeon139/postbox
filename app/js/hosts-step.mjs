// A host’s step from the Hosts tab’s confirms (app/js/hosts-confirm.mjs): Install, Remove or Take over, held while
// it’s on its way, and where focus and a refusal go once it ends.

import { toast } from './ui.mjs';

/**
 * Holds a confirm’s action while its step is on its way, however long it takes: with aria-disabled, as press-once.mjs
 * holds a pressed control, never `disabled`, so focus stays on it. Says whether it wasn’t held already.
 * @param {HTMLElement} go @param {string} text  what it says meanwhile
 */
export const hold = (go, text) => {
  if (go.getAttribute('aria-disabled') === 'true') return false;
  go.setAttribute('aria-disabled', 'true');
  go.textContent = text;
  return true;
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
