// The host editor’s Save and Cancel (app/js/hosts-editor.mjs): Save checks every field as the server does, says which
// need a change, and then saves the fields the person changed since the editor opened and those a save not yet
// answered sent (form-start.mjs, hosts-form.mjs): the host, then each project folder among them. Its answer closes the
// editor it was sent from only while that editor is still open with nothing changed since, and shows a refusal there
// while it’s open, moving focus only when focus is in it; Cancel closes it.

import { checkDestination, checkHostPath, checkHostSettings } from '/shared/remote-settings.mjs';
import { api, client, S } from './client.mjs';
import { h, plural } from './dom.mjs';
import { notSaved, saveChanges, toSend } from './form-start.mjs';
import { patchParts, shownValue, storedFields } from './hosts-form.mjs';
import { FIELDS, parse } from './hosts-settings.mjs';
import { shortPatch } from './hosts-short.mjs';
import { toast } from './ui.mjs';

/** @typedef {import('./hosts.mjs').Panel} Panel @typedef {import('./hosts.mjs').Draft} Draft */

/**
 * Each host’s save on its way, by host id: the editor’s own values it was sent from (from), and whether its first
 * step is stored, as its event or its answer says (landed). It’s the page’s, not one Hosts tab’s, since the tab left and opened again meanwhile
 * is drawn anew, and its editor too waits for the save (#2766).
 * @typedef {{ from: Draft, landed: boolean }} Sending
 * @type {Map<string, Sending>}
 */
const sending = new Map();

/** How many saves have been sent, and by host id, the number of the latest one whose host was saved. */
let saves = 0;
/** @type {Map<string, number>} */
const lastSaved = new Map();

/** @param {Panel} p @param {boolean} [focus]  whether focus goes to the host’s Edit, as it does when the person closes it */
export const closeEditor = (p, focus = true) => {
  const id = p.editing;
  p.editing = null;
  p.draft = null;
  p.paint();
  if (id && focus) document.getElementById(`ho-${id}-edit`)?.focus();
};

/**
 * Whether focus is in the host’s editor: a field of it, or its Save or Cancel under the sheet. A save’s answer moves
 * focus only from there, never from where the person went meanwhile (#2794).
 * @param {string} id
 */
const focusIn = (id) => {
  const at = document.activeElement;
  if (!(at instanceof HTMLElement)) return false;
  return at.id === `ho-${id}-save` || at.id === `ho-${id}-cancel` || at.closest('.ho-editor')?.closest('.ho-card')?.getAttribute('data-host') === id;
};

/** The editor’s actions, pinned under the sheet so they’re in view however long the settings are (#1735). @param {Panel} p @param {any} host */
export const editorActions = (p, host) => {
  // A save of this host on its way holds its Save in the editor it was sent from until its answer, and in another of
  // its editors until its first step is stored (landed); another host’s stays on. It holds with aria-disabled, as
  // press-once.mjs does, so focus can rest on it and stays as it turns on.
  const s = sending.get(host.id);
  const saving = Boolean(s && (p.draft === s.from || !s.landed));
  return [
    h('button.btn', { type: 'button', id: `ho-${host.id}-cancel`, onclick: () => closeEditor(p) }, 'Cancel'),
    h('span.grow'),
    h(
      'button.btn.send',
      {
        type: 'button',
        id: `ho-${host.id}-save`,
        'aria-disabled': saving ? 'true' : null,
        onclick: (/** @type {MouseEvent} */ e) => {
          if (/** @type {HTMLElement} */ (e.currentTarget).getAttribute('aria-disabled') !== 'true') void save(p, S().hosts[host.id] ?? host);
        },
      },
      saving ? 'Saving…' : 'Save',
    ),
  ];
};

/**
 * Checks every field as the server would, keeping each error under its field, and gives what the save sends of the
 * fields that changed (patch): the settings, the destination, the short name and each project’s folder.
 * @param {Panel} p @param {any} host @param {Record<string, any>} patch
 */
function collect(p, host, patch) {
  const d = /** @type {NonNullable<Panel['draft']>} */ (p.draft);
  const parts = patchParts(patch);
  p.errors = {};
  /** @type {Record<string, any>} */
  const settings = {};
  /** @type {Record<string, number>} */
  const keepAlive = {};
  for (const f of FIELDS) {
    const r = parse(f, d.v[f.key], host.settings);
    if (!r.ok) p.errors[f.key] = r.error;
    else if (!parts.settings.includes(f.key)) continue;
    else if (f.key.startsWith('keepAlive.')) keepAlive[f.key.slice(10)] = r.value;
    else settings[f.key] = r.value;
  }
  if (Object.keys(keepAlive).length) settings.keepAlive = keepAlive;
  const dest = checkDestination(d.name);
  if (!dest.ok) p.errors.name = dest.error;
  const short = shortPatch(d, patch);
  if (short.error) p.errors.short = short.error;
  const folderLabel = `The project’s folder on ${dest.ok ? dest.value : host.name}`;
  /** @type {[string, string | null][]} */
  const folders = [];
  for (const pid of parts.folders.filter((id) => S().projects[id])) {
    const v = d.folders[pid].trim();
    const r = v ? checkHostPath(v, folderLabel) : { ok: true };
    if (!r.ok) p.errors[`pf:${pid}`] = /** @type {any} */ (r).error;
    else folders.push([pid, v || null]);
  }
  return { settings, dest, short: short.patch, folders };
}

/** Checks everything, then saves what changed: the host, then each project’s folder. Nothing changed, nothing is sent. @param {Panel} p @param {any} host */
const save = async (p, host) => {
  const d = /** @type {Draft} */ (p.draft);
  const patch = toSend(d.form);
  if (!Object.keys(patch).length) return closeEditor(p);
  const { settings, dest, short, folders } = collect(p, host, patch);
  const { errors } = p;
  const bad = Object.keys(errors).filter((k) => errors[k]);
  if (!bad.length) {
    const all = checkHostSettings(settings, host.settings);
    if (!all.ok) errors.form = all.error;
  }
  if (bad.length || errors.form) {
    p.formError = errors.form ?? `${plural(bad.length, 'field needs', 'fields need')} a change before this can be saved: see the message under each.`;
    p.paint();
    const first = bad[0];
    document
      .getElementById(
        first ? (first.startsWith('pf:') ? `ho-${host.id}-pf-${first.slice(3)}` : `ho-${host.id}-${first.replace('.', '-')}`) : `ho-${host.id}-save`,
      )
      ?.focus();
    return;
  }
  const validDest = /** @type {{ ok: true, value: string }} */ (dest);
  // The editor the save is sent from. Its answer closes it, or shows a refusal in it, only while it’s still the one
  // open on the page: another host’s editor, this host’s opened again, or another tab is what the person is working
  // in now (#2766).
  const open = () => p.draft === d && p.root.isConnected;
  p.formError = '';
  /** @type {Sending} */
  const mine = { from: d, landed: false };
  sending.set(host.id, mine);
  p.paint();
  // Once its first step is stored, the host’s other editors may save again; the one it was sent from waits.
  const landed = () => {
    mine.landed = true;
    if (sending.get(host.id) === mine && !open()) saveOn(host.id);
  };
  const hostPatch = { ...(Object.hasOwn(patch, 'name') ? { name: validDest.value } : {}), ...short, ...(Object.keys(settings).length ? { settings } : {}) };
  try {
    const { moved } = await saveChanges(
      d.form,
      patch,
      () => send(host, hostPatch, folders, landed, ++saves),
      (kept) => (kept?.id ? storedFields(kept) : {}),
    );
    sent(host, mine);
    toast({ title: `Saved ${validDest.value}` });
    // What the person changed while it was on its way stays, in the editor still open.
    if (open() && !moved) closeEditor(p, focusIn(host.id));
  } catch (e) {
    // A later save of the host was sent after this one: the refusal says it’s about this one, not the latest.
    const later = sending.get(host.id) !== mine;
    sent(host, mine);
    const why = [e.message, e.next].filter(Boolean).join(' ');
    refused(p, open(), host, later ? `The earlier save, not your latest one: ${why}` : why, e.reopened, later);
  }
};

/** A save of the host answered: its Save is on again, unless a later save of the host is on its way. @param {any} host @param {Sending} mine */
const sent = (host, mine) => {
  if (sending.get(host.id) !== mine) return;
  sending.delete(host.id);
  saveOn(host.id);
};

/**
 * Turns on the Save of the host’s editor on the page where it is, so what the person is typing there, and the
 * control with focus, stay as they are.
 * @param {string} id
 */
const saveOn = (id) => {
  const b = document.getElementById(`ho-${id}-save`);
  if (b?.getAttribute('aria-disabled') !== 'true') return;
  b.removeAttribute('aria-disabled');
  b.textContent = 'Save';
};

/**
 * Saves the host, then each project’s folder that changed, each once the step before it is answered: only a save’s own
 * answer says it was saved (#2794). The stream brings these too; each answer is folded in as well (fold), so reopening
 * before a late event shows what was saved. Once the stream or the answer brings what a step sent, landed() is called,
 * so a later answer that never comes doesn’t hold the host’s Save in its other editors until a reload (#2766, #2808).
 * @param {any} host @param {Record<string, any>} patch @param {[string, string | null][]} folders @param {() => void} landed
 * @param {number} n  this save’s number @returns {Promise<any>}  the host as saved
 */
const send = async (host, patch, folders, landed, n) => {
  const hostWas = S().hosts[host.id];
  const name = patch.name ?? host.name;
  const hostIn = () => {
    const now = S().hosts[host.id];
    return (
      Boolean(now) &&
      now.name === name &&
      (patch.short === undefined || (now.short ?? '') === patch.short) &&
      (patch.settings === undefined || holds(now.settings, patch.settings))
    );
  };
  // A save of only folders sends the host nothing.
  const kept = Object.keys(patch).length ? await heard(api(`/api/hosts/${host.id}`, patch, 'PATCH'), hostIn, landed) : null;
  fold('hosts', hostWas, kept);
  lastSaved.set(host.id, Math.max(n, lastSaved.get(host.id) ?? 0));
  for (const [pid, folder] of folders) {
    // A later save, from the editor opened again with these folders, has each as the person left it there.
    if ((lastSaved.get(host.id) ?? 0) > n) return kept;
    const projectWas = S().projects[pid];
    const folderIn = () => (S().projects[pid]?.hostFolders?.[host.id] ?? null) === folder;
    fold('projects', projectWas, await heard(api(`/api/projects/${pid}/hosts/${host.id}/folder`, { folder }, 'PUT'), folderIn, landed));
  }
  return kept;
};

/**
 * A request’s answer. A change the stream brings first that leaves the page holding what the request sent calls
 * landed; it doesn’t end the request, since that change may be another page’s, and the answer a refusal. An answer
 * that it was stored calls landed too, as its event may come later, or a later step never answer (#2808).
 * @param {Promise<any>} request @param {() => boolean} holds  whether the page holds what the request sent
 * @param {() => void} landed
 */
const heard = (request, holds, landed) => {
  const off = client.on(() => {
    if (!holds()) return;
    off();
    landed();
  });
  return request
    .then((answer) => {
      landed();
      return answer;
    })
    .finally(off);
};

/** Whether a stored setting is the one sent; keepAlive may hold more than was sent. @param {any} have @param {any} want @returns {boolean} */
const holds = (have, want) =>
  want && typeof want === 'object' && !Array.isArray(want)
    ? Object.entries(want).every(([k, v]) => holds(have?.[k], v))
    : JSON.stringify(have) === JSON.stringify(want);

/** By entry, kind:id, the seq of the newest answer put into the page’s state. @type {Map<string, number>} */
const folded = new Map();

/**
 * Puts a save’s answer into the page’s state, unless the stream, or a newer answer for the entry, has moved past it.
 * An answer with its event’s seq goes in while the stream hasn’t brought that event and no answer with a later seq
 * went in for the entry (#2766; #2794, item 6). One held behind a commit has no seq: it goes in only while the page
 * still holds the very entry the save was sent for (#2725).
 * @param {'hosts' | 'projects'} kind @param {any} was  the entry as the save was sent @param {any} answer
 */
const fold = (kind, was, answer) => {
  if (!answer?.id) return;
  const { seq, ...entry } = answer;
  const key = `${kind}:${answer.id}`;
  const fresh = typeof seq === 'number' ? client.seq < seq && seq > (folded.get(key) ?? 0) : Boolean(was) && S()[kind][answer.id] === was;
  if (!fresh) return;
  S()[kind][answer.id] = entry;
  if (typeof seq === 'number') folded.set(key, seq);
};

/**
 * A save refused, or lost on the way: under the editor it was sent from while that’s still open; otherwise under the
 * host’s editor opened with the values it sent, which put back each one still showing what was sent and name it
 * (form-start.mjs), unless a later save of the host was sent, whose own refusal may show there; otherwise in a toast
 * naming the host, never in another host’s editor (#2766).
 * @param {Panel} p @param {boolean} open  whether that editor is still open @param {any} host @param {string} why
 * @param {{ form: import('./form-start.mjs').Form, put: [string, any][] } | null | undefined} reopened
 * @param {boolean} later  whether a later save of the host was sent
 */
const refused = (p, open, host, why, reopened, later) => {
  if (open) {
    const had = focusIn(host.id);
    p.formError = why;
    p.paint();
    if (had) document.getElementById(`ho-${host.id}-save`)?.focus();
    return;
  }
  const text = notSaved(
    why,
    (reopened?.put ?? []).map(([k, v]) => shownValue(k, v)),
  );
  if (reopened?.form.refused && !later) return reopened.form.refused(text);
  toast({ title: `Couldn’t save ${host.name}`, text, level: 'blocking' });
};
