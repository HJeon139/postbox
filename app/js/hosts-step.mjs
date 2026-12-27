// A host’s step from the Hosts tab’s confirms (app/js/hosts-confirm.mjs): Install, Remove or Take over, and where focus
// and a refusal go once it ends. Its hold, one step per host at a time, is app/js/step-hold.mjs’s.

import { toast } from './ui.mjs';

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
