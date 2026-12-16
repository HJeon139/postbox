// The cards Postbox draws for permissions, not catalog blocks: a call waiting for your answer, a call Claude Code
// refused, and an agent asking for a tool that’s turned off for it.

import { renderMarkdown } from '/shared/markdown.mjs';
import { subagentOf } from '/shared/subagent-words.mjs';
import { api, S } from './client.mjs';
import { h, icon, trusted } from './dom.mjs';
import { focusComposer } from './hop-card.mjs';
import { scrollStop } from './scroll-stop.mjs';
import { toast } from './ui.mjs';

export { denialBlock } from './denial-card.mjs';

// An agent in “ask” mode waits here before a risky tool call. It isn’t a catalog block: Postbox draws it,
// and your answer goes straight back to the waiting tool call rather than to the agent as a message.
const PERMISSION_DONE = {
  allowed: 'Allowed',
  'allowed-always': 'Always allowed',
  'allowed-edited': 'Allowed with your edit',
  denied: 'Not allowed',
  expired: 'Expired: the turn ended before you answered',
  // A card for a turn on a host (#120, server/remote/turns.mjs): the host’s wait ran out (noAnswer), the agent gave up
  // on the call, or the host ended the prompt and couldn’t write that down.
  canceled: 'Canceled by the agent',
  ended: 'Ended: Postbox couldn’t save the expiry',
};
/**
 * What an answered card says. One left until Claude Code gave up on the call says how long it waited (#220), and one
 * whose host’s wait ran out says nobody answered in time (#120).
 */
/** @param {import('/shared/stored-types.mjs').PermissionItem} it */
function doneText(it) {
  if (it.lateAnswer) return 'Expired: your answer reached the host after it stopped waiting, so it didn’t allow it';
  if (it.waitedMs) return `Expired: nobody answered within ${Math.round(it.waitedMs / 3600000)} hours`;
  if (it.status === 'expired' && it.noAnswer) return 'Expired: nobody answered in time';
  return PERMISSION_DONE[String(it.status)] ?? it.status;
}
/**
 * Where a write outside Postbox lands, as the card says it: each place in bold, with its target (server/write-guard.mjs,
 * whereOf), joined by “and” when a command writes to more than one, as git push && gh pr create does (#296).
 * @param {import('/shared/stored-types.mjs').PermissionPlace & { also?: import('/shared/stored-types.mjs').PermissionPlace[] }} where
 */
const whereWords = (where) =>
  [where, ...(where.also ?? [])].flatMap((w, i) => [i ? ' and ' : '', h('b', w.server), w.target ? ` (${w.target.what} “${w.target.name}”)` : '']);

/** @param {import('/shared/stored-types.mjs').PermissionItem} it */
function checkPermission(it) {
  if (it.always && !it.always.lines) throw new Error('Permission rule lines are missing.');
  if (it.always?.lines?.some((line) => typeof line.text !== 'string')) throw new Error('Permission rule text is missing.');
  if (it.draft && (typeof it.draft.field !== 'string' || typeof it.draft.text !== 'string')) throw new Error('Permission draft is incomplete.');
}

/**
 * The answers (#66, #10): Allow; Always allow, with the rule and where it’s saved shown in words first; Edit, which
 * changes the command (or the input’s JSON) and allows that; Don’t allow, with an optional reason the agent reads.
 */
/** @param {import('/shared/stored-types.mjs').PermissionItem} it @param {{ threadId: string, answered: () => void }} ctx */
export function permissionBlock(it, ctx) {
  if (!it.status) throw new Error('Permission status is missing.');
  checkPermission(it);
  const open = it.status === 'open';
  const act = (action, values = {}) =>
    api(`/api/threads/${ctx.threadId}/items/${it.id}/act`, { action, values })
      .then(ctx.answered)
      .catch((e) => {
        // A repeat (a double click, another tab) is answered already, and the card redraws from that (#2003).
        if (e.code === 'answered') return;
        toast({ title: 'That didn’t go through', text: e.message, level: 'blocking' });
        throw e;
      });
  // A button whose failure the toast above has said: nothing else waits on it.
  const press = (action) => () => act(action).catch(() => null);
  const titleId = `pm-${it.id}`;
  const by = it.who ? subagentOf(String(it.handle), it.who) : it.handle;
  const bash = it.tool === 'Bash';
  // Edit and Don’t allow open a small form in the card; only one at a time.
  const form = h('div.perm-form');
  const foot = h('div.block-foot');
  const buttons = () => [
    h('button.btn', { type: 'button', onclick: press('allow') }, 'Allow'),
    it.always ? h('button.btn', { type: 'button', 'aria-describedby': `${titleId}-always`, onclick: press('always') }, 'Always allow') : null,
    // Edit needs the call’s whole input: one too large to keep here can only be allowed as it is.
    it.input ? h('button.btn', { type: 'button', 'aria-expanded': 'false', onclick: (e) => showEdit(e.currentTarget) }, 'Edit…') : null,
    h('button.btn', { type: 'button', 'aria-expanded': 'false', onclick: (e) => showDeny(e.currentTarget) }, 'Don’t allow…'),
    h('span.small.dim', `${by} is waiting for you.`),
  ];
  const close = (back) => {
    form.replaceChildren();
    for (const b of foot.querySelectorAll('[aria-expanded]')) b.setAttribute('aria-expanded', 'false');
    back?.focus();
  };
  function showEdit(button) {
    close();
    button.setAttribute('aria-expanded', 'true');
    const start = bash ? String(/** @type {Record<string, unknown>} */ (it.input).command ?? '') : JSON.stringify(it.input, null, 2);
    const id = `${titleId}-edit`;
    const err = h('p.err', { id: `${id}-err`, hidden: true });
    const box = h(
      `textarea.textarea.mono`,
      { id, rows: String(Math.min(12, start.split('\n').length + 1)), spellcheck: 'false', 'aria-describedby': `${id}-err` },
      start,
    );
    const submit = () => {
      let values;
      if (bash) values = { command: box.value };
      else {
        // Checked here first, so a typo is caught before it reaches the agent; the server checks it again.
        try {
          const v = JSON.parse(box.value);
          if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('It has to be a JSON object, like the one it started from.');
        } catch (e) {
          err.hidden = false;
          err.textContent = `This doesn’t parse: ${e.message}`;
          box.classList.add('invalid');
          box.focus();
          return;
        }
        values = { input: box.value };
      }
      act('edit', values).catch(() => box.focus());
    };
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close(button);
      }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        submit();
      }
    });
    form.replaceChildren(
      h('label.label', { for: id }, bash ? 'The command to run instead' : 'The input to use instead (JSON)'),
      box,
      err,
      h(
        'div.row-flex',
        h('button.btn.send', { type: 'button', onclick: submit }, 'Allow with this edit'),
        h('button.btn.ghost', { type: 'button', onclick: () => close(button) }, 'Cancel'),
      ),
    );
    box.focus();
  }
  function showDeny(button) {
    close();
    button.setAttribute('aria-expanded', 'true');
    const id = `${titleId}-why`;
    const why = h('input.input', { id, placeholder: 'Optional: what to do instead', maxlength: '1000' });
    const submit = () => act('deny', { reason: why.value }).catch(() => why.focus());
    why.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void submit();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        close(button);
      }
    });
    form.replaceChildren(
      h('label.label', { for: id }, `Why not? ${it.handle} reads this`),
      why,
      h(
        'div.row-flex',
        h('button.btn.send', { type: 'button', onclick: submit }, 'Don’t allow'),
        h('button.btn.ghost', { type: 'button', onclick: () => close(button) }, 'Cancel'),
      ),
    );
    why.focus();
  }
  if (open) foot.append(...buttons().filter(Boolean));
  const done = it.status.startsWith('allowed');
  return h(
    'div.col.block',
    { role: 'group', 'aria-labelledby': titleId, class: open ? '' : 'answered', style: open ? { borderColor: 'var(--accent)' } : {} },
    h(
      'div.block-head',
      open ? h('span.g.g-needs', { 'aria-hidden': 'true' }) : null,
      h('span.title.grow', { id: titleId }, `Let ${by} ${it.summary}?`),
      h('span.kind', 'Permission · ', h('span.tool-name', it.tool)),
    ),
    h(
      'div.block-body',
      // A write outside Postbox (#112): say so, and show its draft as it will read, before anything exists outside.
      outsideNote(it, open),
      it.draft ? draftView(/** @type {{ field: string, text: string }} */ (it.draft)) : null,
      // The whole command, wrapped: you decide on what you can see.
      it.detail ? h('pre.md-code.perm-detail', h('code', it.detail)) : null,
      // What Always allow saves, in words, before you click it.
      open && it.always
        ? h(
            'div.small.perm-always',
            { id: `${titleId}-always` },
            /** @type {{ rule?: string, text: string }[]} */ (it.always.lines).map((l) =>
              h('p', l.rule ? ['Always allow ', h('code', l.rule), l.text.slice(`Always allow ${l.rule}`.length)] : l.text),
            ),
            // What Always allow gives up on a write outside Postbox (#112): the draft step, for that tool.
            it.outside ? h('p', `From now on ${by} can use `, h('code', it.tool), ' without showing you a draft.') : null,
          )
        : null,
      open ? form : null,
      !open
        ? h(
            'span.answered-note',
            icon(done ? 'check' : 'x', 'i-sm'),
            doneText(it),
            it.status === 'allowed-always' && it.always
              ? ` (${/** @type {{ rule?: string, text: string }[]} */ (it.always.lines).map((l) => l.rule ?? l.text).join(', ')})`
              : '',
          )
        : null,
      !open && it.edited ? h('pre.md-code.perm-detail', { 'aria-label': 'What ran instead' }, h('code', it.edited)) : null,
      !open && it.reason ? h('p.small', h('b', 'Your reason: '), it.reason) : null,
    ),
    open ? foot : dismissFoot(it, act),
  );
}

/** @param {import('/shared/stored-types.mjs').PermissionItem} it @param {boolean} open */
function outsideNote(it, open) {
  return it.outside
    ? h(
        'p.small',
        h('b', 'This writes outside Postbox'),
        it.where ? [', to ', ...whereWords(it.where)] : '',
        '.',
        open ? ' Nothing is created, sent or changed until you allow it.' : '',
      )
    : null;
}

/** A write outside Postbox’s draft, rendered as it will read (#112). @param {{ field: string, text: string }} draft */
function draftView(draft) {
  // A tab stop only while it scrolls (#1968).
  return scrollStop(
    h(
      'div.col.perm-draft',
      { role: 'group', 'aria-label': 'The draft' },
      h('span.label', `The draft, from ${draft.field}`),
      h('div.md', { html: trusted(renderMarkdown(draft.text)) }),
    ),
  );
}

/**
 * Dismiss, on a closed card its agent still needs you for (#721): nobody can answer it any more, so this is the way to
 * stop it counting as waiting for you. A closed card the agent doesn’t need you for offers nothing.
 * @param {import('/shared/stored-types.mjs').PermissionItem} it @param {(action: string) => Promise<unknown>} act
 */
function dismissFoot(it, act) {
  const se = S().sessions?.[String(it.sessionId)];
  if (se?.needs?.itemId !== it.id) return null;
  return h(
    'div.block-foot',
    // act’s toast says what went wrong, and the button stays to try again.
    h('button.btn', { type: 'button', onclick: () => act('dismiss').catch(() => null) }, 'Dismiss'),
    h('span.small.dim', `This can’t be answered any more, but ${it.handle} still shows as waiting for you on it.`),
  );
}

// An agent asks for a tool the person turned off for it (#104). The card says what turning it on does before the click:
// it changes the persona, in every conversation, and the permission mode still decides each call.
/** @param {import('/shared/stored-types.mjs').ToolAskItem} it @param {{ threadId: string }} ctx */
export function toolAskBlock(it, ctx) {
  const open = it.status === 'open';
  const act = (action) =>
    api(`/api/threads/${ctx.threadId}/items/${it.id}/act`, { action })
      .then(focusComposer)
      .catch((e) => e.code === 'answered' || toast({ title: 'That didn’t go through', text: e.message, level: 'blocking' }));
  const titleId = `ta-${it.id}`;
  return h(
    'div.col.block',
    { role: 'group', 'aria-labelledby': titleId, class: open ? '' : 'answered', style: open ? { borderColor: 'var(--accent)' } : {} },
    h(
      'div.block-head',
      open ? h('span.g.g-needs', { 'aria-hidden': 'true' }) : null,
      h('span.title.grow', { id: titleId }, `${it.handle} asks you to turn on “${it.label}”`),
      // Turned on from the card, the agent panel or the persona sheet (#237): the card says what’s true now.
      h('span.kind', it.status === 'on' ? 'Turned on · ' : 'Turned off · ', h('span.tool-name', it.tool)),
    ),
    h(
      'div.block-body',
      h('p', it.status === 'on' ? `It was turned off for ${it.handle} in Postbox.` : `It’s turned off for ${it.handle} in Postbox, so it can’t use it here.`),
      it.why ? h('p.small', h('b', `${it.handle}: `), it.why) : null,
      open
        ? h(
            'p.small.dim',
            `Turning it on ticks it in ${it.handle}’s Tools, in every conversation, from its next turn. Its permission mode still decides each call.`,
          )
        : h('span.answered-note', icon(it.status === 'on' ? 'check' : 'x', 'i-sm'), it.status === 'on' ? 'Turned on.' : 'Kept off.'),
    ),
    open
      ? h(
          'div.block-foot',
          h('button.btn', { type: 'button', onclick: () => act('on') }, `Turn on for ${it.handle}`),
          h('button.btn.ghost', { type: 'button', onclick: () => act('off') }, 'Keep it off'),
        )
      : null,
  );
}
