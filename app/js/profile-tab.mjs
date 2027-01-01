// Settings › Profile (#558): who you say you are, so agents know how to address you and which names elsewhere are
// yours. Everything on it is optional and yours to write. It shows exactly what agents are told, as it is saved.

import { PROFILE } from '/shared/limits.mjs';
import { ALIAS_KINDS, aboutThePerson } from '/shared/profile.mjs';
import { api, client, S } from './client.mjs';
import { h } from './dom.mjs';
import { followStored, notSaved, openForm, otherPageLine, saveChanges, sentOf, toSend } from './form-start.mjs';
import { otherPerson } from './speaker-line.mjs';
import { toast } from './ui.mjs';

/**
 * A field of the tab: it stops at its bound as you type (`max`, from PROFILE), so a save never cuts what you see. Under
 * it, a line says when another page changed it too (form-start.mjs). @returns {{ el: HTMLElement, control: HTMLInputElement, line: HTMLElement }}
 */
const field = (
  /** @type {string} */ key,
  /** @type {string} */ id,
  /** @type {string} */ label,
  /** @type {string} */ value,
  /** @type {string} */ help,
  /** @type {{ max: number, big?: boolean }} */ { max, big = false },
) => {
  const attrs = { id, maxlength: String(max), 'aria-describedby': `${id}-help ${id}-other` };
  const control = big ? h('textarea.textarea', { ...attrs, rows: 2 }, value) : h('input.input', { ...attrs, value });
  const line = otherPageLine(key);
  line.id = `${id}-other`;
  const el = h('div.field', h('label.label', { for: id }, label), control, h('span.help', { id: `${id}-help` }, help), line);
  return { el, control: /** @type {HTMLInputElement} */ (control), line };
};

/** One alias a line, as “kind: value”; a line with no kind it knows is “other”. */
const aliasLines = (/** @type {any[]} */ list) => list.map((a) => `${a.kind}: ${a.value}`).join('\n');
const aliasesOf = (/** @type {string} */ lines) =>
  lines
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const at = l.indexOf(':');
      const kind = at > 0 ? l.slice(0, at).trim().toLowerCase() : '';
      return ALIAS_KINDS.includes(kind) ? { kind, value: l.slice(at + 1).trim() } : { kind: 'other', value: l };
    });

/** What agents are told, as it is saved: the turn’s own lines, or that there is nothing yet. */
function told(/** @type {any} */ profile) {
  const lines = aboutThePerson(profile);
  return h(
    'div.field',
    h('span.label', 'What agents are told'),
    lines.length
      ? h('pre.small.mono', { id: 'pf-told', style: { margin: 0, whiteSpace: 'pre-wrap' } }, lines.join('\n'))
      : h('span.help', { id: 'pf-told' }, 'Nothing yet: agents call you “the person”.'),
    h(
      'span.help',
      'Agents are told this in each turn. Clearing a field stops that; an agent that already heard it may remember it in that conversation, and a new conversation starts clean.',
    ),
  );
}

/** The one looking: their record among the people (state.people) once they’ve saved one, else who the server said they are. */
export const me = () => S().people?.[client.config?.me?.id] ?? client.config?.me ?? null;

/** What they’re called here: the name they saved, else the one their sign-in or their computer’s account gave. */
export const called = (/** @type {any} */ person) => person?.profile?.name ?? person?.name ?? '';

/**
 * Whose message it is, over a person’s message (#1742): “You” for the one looking and for a message that names no
 * sender, else what the person who sent it is called. @param {import('/shared/stored-types.mjs').Item} it
 */
export const saidBy = (it) => {
  const other = otherPerson(it);
  return other ? called(S().people[other]) : 'You';
};

/** The letters of the top bar’s button: the initials of what the one looking is called. */
const initials = () =>
  called(me())
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((/** @type {string} */ w) => w[0].toUpperCase())
    .join('') || '?';

/**
 * The top bar’s way into Settings: the one looking, by their initials, opening on their profile. Its name stays
 * “Settings”, which is what it opens; the initials are drawn, not text, so the name and what shows don’t disagree.
 * @param {(tab: string) => void} openSettings
 */
export const meButton = (openSettings) =>
  h(
    'button.btn.icon.sm.ghost',
    { type: 'button', 'aria-label': 'Settings', title: called(me()) || null, onclick: () => openSettings('profile') },
    h('span.me-icon', { id: 'me-icon', 'aria-hidden': 'true', 'data-initials': initials() }),
  );

/**
 * The people of this Postbox, the one looking included whether or not they’ve saved anything, for the lists that show
 * them (People, a room’s members). @returns {any[]}
 */
export function people() {
  const mine = me();
  const kept = Object.values(S().people ?? {});
  return mine && !kept.some((p) => p.id === mine.id) ? [mine, ...kept] : kept;
}

/** The profile as the tab shows it: aliases as their lines. @param {any} profile */
const shownProfile = (profile) => ({
  name: profile?.name ?? '',
  aliases: aliasLines(profile?.aliases ?? []),
  preferences: profile?.preferences ?? '',
  timezone: profile?.timezone ?? '',
  pronouns: profile?.pronouns ?? '',
});

/** The name’s help: until they first save, it says where the name in the field comes from. @param {any} person @param {boolean} kept */
const nameHelp = (person, kept) =>
  `How agents address you.${kept ? '' : ` It starts as “${person.name}”, from your computer’s account, and agents aren’t told it until you save.`}`;

/**
 * The Profile tab. It starts from the profile as saved (form-start.mjs), so its Save sends only what you changed.
 * @param {() => void} _paint  repaints the tabs; a save’s answer doesn’t, so what you typed since stays
 * @param {(...actions: any[]) => null} setFoot  pins the tab’s actions under the sheet
 */
export function profile(_paint, setFoot) {
  const person = me();
  if (!person) return [h('p', 'Postbox doesn’t know who you are yet. Reload the page.')];
  const form = openForm('profile', shownProfile(person.profile));
  // Until they first save, the Name field holds the one their account gave, which is theirs to change or clear. It
  // starts from nothing stored, so Save sends it, as its help says. Once they have saved, it holds what they saved: a
  // name they emptied stays empty. A record kept because they sent a message (`unsaved`, server/people.mjs) isn’t a save.
  const saved = () => Boolean(S().people?.[person.id]) && !me()?.unsaved;
  const kept = Boolean(sentOf('profile')) || saved();
  const { start } = form;
  const fields = {
    name: field('name', 'pf-name', 'Name', kept ? start.name : person.name, nameHelp(person, kept), { max: PROFILE.name }),
    aliases: field(
      'aliases',
      'pf-aliases',
      'Also written as',
      start.aliases,
      `One a line, up to ${PROFILE.aliases}, such as “github: your-login” or “git: Your Commit Name”, so agents know those are you.`,
      { max: PROFILE.aliases * (PROFILE.alias + 10), big: true },
    ),
    preferences: field(
      'preferences',
      'pf-prefs',
      'Preferences',
      start.preferences,
      'In your own words: language, spelling, reply length, what to ask before doing.',
      {
        max: PROFILE.preferences,
        big: true,
      },
    ),
    timezone: field('timezone', 'pf-tz', 'Time zone', start.timezone, 'Such as America/Los_Angeles.', { max: PROFILE.timezone }),
    pronouns: field(
      'pronouns',
      'pf-pronouns',
      'Pronouns',
      start.pronouns,
      'How agents refer to you when they write about you to others. Used as given, never guessed.',
      {
        max: PROFILE.pronouns,
      },
    ),
  };
  const all = Object.entries(fields);
  form.values = () => Object.fromEntries(all.map(([k, f]) => [k, f.control.value]));
  form.set = (k, v) => {
    // A first save refused: nothing is saved still, so the Name goes back to the one their account gave.
    if (k === 'name' && !saved()) v = person.name;
    fields[/** @type {keyof typeof fields} */ (k)].control.value = v;
  };
  form.alive = () => fields.name.control.isConnected;
  form.stored = () => shownProfile(me()?.profile);
  followStored(
    all.map(([, f]) => f.line),
    form,
    { control: (k) => fields[/** @type {keyof typeof fields} */ (k)]?.control ?? null },
  );
  setFoot(h('span.grow'), h('button.btn.send', { type: 'button', id: 'pf-save', onclick: () => save(form, fields.name.el) }, 'Save profile'));
  return [...all.map(([, f]) => f.el), told(person.profile)];
}

/**
 * Saves what changed. Its answer changes no field: only what agents are told, the top bar’s initials and the name’s
 * help, which shows where the name came from until the first save. @param {import('./form-start.mjs').Form} form @param {HTMLElement} name
 */
function save(form, name) {
  const patch = toSend(form);
  if (!Object.keys(patch).length) return toast({ title: 'Nothing to save', text: 'No field changed since the tab opened or your last save.' });
  const sent = Object.hasOwn(patch, 'aliases') ? { ...patch, aliases: aliasesOf(patch.aliases) } : patch;
  // The server keeps each field on one line, trimmed: the form starts from that, and the text sent reads as unchanged.
  return saveChanges(
    form,
    patch,
    () => api('/api/me', { profile: sent }, 'PUT'),
    (kept) => shownProfile(kept.profile),
  )
    .then(({ answer: kept }) => {
      // The page hears of it on the stream too; this is so the tab and the top bar show it at once.
      S().people[kept.id] = kept;
      const icon = document.getElementById('me-icon');
      if (icon) icon.dataset.initials = initials();
      toast({ title: 'Profile saved', text: 'Agents read it from their next turn.' });
      // On Profile, this one or the one come back to, only what agents are told changes.
      document.getElementById('pf-told')?.parentElement?.replaceWith(told(kept.profile));
      const help = name.querySelector('#pf-name-help');
      if (help) help.textContent = nameHelp(kept, true);
    })
    .catch((e) => {
      const put = (e.reopened?.put ?? []).map((/** @type {[string, any]} */ [, v]) => String(v).replace(/\s*\n\s*/g, ', '));
      toast({ title: 'Couldn’t save your profile', text: notSaved(e.message, put), level: 'blocking' });
    });
}
