// What the Hosts tab (app/js/hosts.mjs) asks before it acts on a host (#120): installing Postbox there, in
// describeInstall’s words; taking the host over from another Postbox; and removing it, there and then here. Each is an
// alert dialog whose action says what it does, and a refusal shows in it with its next step.

import { api, S } from './client.mjs';
import { fill, h, icon, plural } from './dom.mjs';
import { heard } from './go-when-there.mjs';
import { withCode } from './hosts-parts.mjs';
import { closedIfGone, closeWhenGone, doneWith, focusNew, refusedClosed } from './hosts-step.mjs';
import { HOLD_MS } from './press-once.mjs';
import { ended, free, hold, waitForStep } from './step-hold.mjs';
import { openDialog, say, toast } from './ui.mjs';

/** Why an install failed, and what to do next. @param {any} e */
const installFailed = (e) =>
  h(
    'div.callout',
    icon('warn'),
    h(
      'div.grow',
      { style: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 } },
      h('b', { style: { overflowWrap: 'anywhere' } }, e.message),
      e.next ? h('p', { style: { margin: 0, overflowWrap: 'anywhere' } }, withCode(e.next)) : null,
    ),
  );

/**
 * The install confirm’s Install, which installs and says how it went. From a reply that failed because this Postbox
 * isn’t on the host (#732), it asks the reply’s own route, which installs the same way and then retries the reply.
 * @param {any} host @param {HTMLElement} result @param {() => void} close @param {Reply | null} reply
 */
function installGo(host, result, close, reply) {
  const go = h(
    'button.btn.send',
    {
      type: 'button',
      id: 'ho-install-go',
      onclick: async () => {
        if (!hold(host.id, go, 'Installing…')) return;
        fill(result);
        try {
          const r = await api(reply ? `/api/threads/${reply.threadId}/items/${reply.itemId}/install` : `/api/hosts/${host.id}/install`, {});
          ended(host.id);
          doneWith(go, close);
          toast({
            title: r.installed === false ? `This Postbox was already on ${host.name}` : `Installed Postbox on ${host.name}`,
            text: afterInstall(reply, r),
          });
        } catch (e) {
          ended(host.id);
          // Heard gone while it was on its way: nothing is left to install on, or to try again.
          if (closedIfGone(host.id, go, close)) return;
          if (!go.isConnected) return refusedClosed(`Couldn’t install Postbox on ${host.name}`, e);
          fill(result, installFailed(e));
          free(go, 'Install again');
        }
      },
    },
    'Install',
  );
  return waitForStep(host.id, go);
}

/**
 * What the toast says after an install: from a reply, that it was sent again, or why not (its Retry got there first);
 * the install worked either way. @param {Reply | null} reply @param {any} r  the route’s answer
 */
const afterInstall = (reply, r) => {
  const connects = 'Postbox connects when an agent’s turn there needs it.';
  if (!reply) return connects;
  return r.retried === false
    ? `${r.notRetried ?? 'The reply wasn’t sent again from here.'} ${connects}`
    : 'Postbox reconnected and sent the failed turn’s messages again.';
};

/** @typedef {{ threadId: string, itemId: string }} Reply  a failed reply that offers Install this Postbox and reconnect */

/**
 * Installing writes on both computers, so it says what it writes, in describeInstall’s words, then installs. reply:
 * the failed reply it was opened from, which is sent again once it’s installed.
 * @param {any} host @param {Reply | null} [reply]
 */
export const confirmInstall = async (host, reply = null) => {
  let about;
  try {
    about = await api(`/api/hosts/${host.id}/install`, undefined, 'GET');
  } catch (e) {
    toast({ title: `Couldn’t get ready to install on ${host.name}`, text: e.message, level: 'blocking' });
    return;
  }
  const result = h('div.ho-install-result', { role: 'alert' });
  const go = installGo(host, result, () => dlg.close(), reply);
  const dlg = openDialog({
    title: `Install Postbox on ${host.name}?`,
    role: 'alertdialog',
    body: [
      h('p.ho-install-text', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 } }, about.text),
      about.commands?.length
        ? h(
            'details.ho-install-commands',
            h('summary.small', { style: { cursor: 'pointer' } }, 'The commands ssh runs there'),
            about.commands.map((/** @type {string} */ c) =>
              h('code', { style: { display: 'block', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', marginTop: '6px' } }, c),
            ),
          )
        : null,
      result,
    ],
    foot: [h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'Cancel'), go],
    initialFocus: () => go,
    onClose: closeWhenGone(host.id, go, () => dlg.close()),
  });
};

/** Another Postbox drives the host: taking over disconnects it, so it says so first. @param {any} host */
export const confirmTakeover = (host) => {
  const go = h(
    'button.btn.send',
    {
      type: 'button',
      id: 'ho-takeover-go',
      onclick: () => {
        if (!hold(host.id, go, 'Taking over…')) return;
        api(`/api/hosts/${host.id}/retry`, { takeover: true })
          .then(() => {
            ended(host.id);
            doneWith(go, dlg.close);
            say(`Taking over ${host.name}`);
          })
          .catch((e) => {
            ended(host.id);
            if (closedIfGone(host.id, go, dlg.close)) return;
            free(go, 'Take over');
            toast({ title: `Couldn’t take over ${host.name}`, text: [e.message, e.next].filter(Boolean).join(' '), level: 'blocking' });
          });
      },
    },
    'Take over',
  );
  waitForStep(host.id, go);
  const dlg = openDialog({
    title: `Take over ${host.name}?`,
    role: 'alertdialog',
    body: [
      h(
        'p',
        { style: { margin: 0 } },
        `Another Postbox is connected to ${host.name} and driving it, such as Postbox on another computer of yours. Only one Postbox can drive a host at a time.`,
      ),
      h(
        'p',
        { style: { margin: 0 } },
        `Taking over disconnects the other one: it stops following its turns on ${host.name}, and can’t start new ones there until it takes over again. Turns already running there keep running.`,
      ),
    ],
    foot: [h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'Cancel'), go],
    initialFocus: () => go,
    onClose: closeWhenGone(host.id, go, () => dlg.close()),
  });
};

/** Why a removal was refused, and what to do next. @param {any} e */
const removeFailed = (e) =>
  h(
    'div.callout',
    icon('warn'),
    h(
      'div.grow',
      { style: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 } },
      h('p', { style: { margin: 0, overflowWrap: 'anywhere' } }, e.message),
      e.next ? h('p.ho-remove-next', { style: { margin: 0, overflowWrap: 'anywhere' } }, withCode(e.next)) : null,
    ),
  );

/**
 * The remove confirm’s action, which removes the host and says how it went.
 * @param {any} host @param {HTMLElement} status @param {{ noToken: boolean, label: string }} o @param {() => void} close
 */
function removeGo(host, status, { noToken, label }, close) {
  const go = h(
    'button.btn.danger',
    {
      type: 'button',
      id: 'ho-remove-go',
      // It names the host, whose name may be long: it wraps rather than run off a narrow window.
      style: { whiteSpace: 'normal', overflowWrap: 'anywhere', height: 'auto', minHeight: '32px', paddingBlock: '6px' },
      onclick: async () => {
        if (!hold(host.id, go, noToken ? 'Removing…' : `Removing Postbox from ${host.name}…`)) return;
        fill(status);
        try {
          const r = await api(`/api/hosts/${host.id}`, undefined, 'DELETE');
          const open = go.isConnected;
          doneWith(go, close);
          // Its card, and the Remove… focus went back to, go with the host.
          if (open) focusNew();
          toast({ title: `Removed ${host.name}`, text: r.stopped ? `Stopped ${plural(r.stopped, 'turn')} there first.` : '' });
          // Its card stays until the page hears the host go, so the step does too: a retry from it would find it gone.
          await heard(() => !S().hosts?.[host.id], HOLD_MS);
          ended(host.id);
        } catch (e) {
          ended(host.id);
          // Heard gone while it was on its way, by another page or by its own removal whose answer was lost.
          if (closedIfGone(host.id, go, close)) return;
          if (!go.isConnected) return refusedClosed(`Couldn’t remove ${host.name}`, e);
          fill(status, removeFailed(e));
          free(go, 'Try again');
        }
      },
    },
    icon('trash', 'i-sm'),
    label,
  );
  return waitForStep(host.id, go);
}

/**
 * What removing does, said first: what it deletes there (or, with no token here, that it only forgets the host), the
 * agents placed there, and what happens when the host doesn’t confirm.
 * @param {any} host @param {{ noToken: boolean, placed: any[], forgets: string }} o
 */
const removeBody = (host, { noToken, placed, forgets }) => [
  noToken
    ? h(
        'p',
        { style: { margin: 0 } },
        `This computer has no token for ${host.name}, so Postbox can’t reach anything of its own there. It forgets the host here: ${forgets}. Any Postbox files on ${host.name} stay, in ~/.postbox-remote.`,
      )
    : h(
        'p',
        { style: { margin: 0 } },
        `Postbox stops the daemon and every turn still running on ${host.name}, and deletes ~/.postbox-remote there: its code, token, logs and turn records. Then it forgets the host here: ${forgets}. The agents’ working folders there, under ~/postbox-work, stay. Another Postbox that uses ${host.name} loses its access too, since the token goes.`,
      ),
  placed.length
    ? h(
        'p',
        { style: { margin: 0 } },
        `${placed.map((p) => p.handle).join(', ')} ${placed.length === 1 ? 'runs' : 'run'} there, and can’t start a turn until you pick another place for ${placed.length === 1 ? 'it' : 'them'}.`,
      )
    : null,
  noToken
    ? null
    : h(
        'p.small.dim',
        { style: { margin: 0 } },
        `If ${host.name} can’t be reached or doesn’t confirm, Postbox keeps the host and its token, so you can try again.`,
      ),
];

/**
 * While Postbox installs its version on the host by itself (#464-b2a), Remove waits for that install to end, then
 * removes it, so the confirm says so. null otherwise, and for an install a crash cut off (its status has an error).
 * It’s read once, as the dialog opens, on purpose: an install that ends or starts while it’s open changes only how
 * long Remove waits, not what it does, and the next open reads the status again.
 * @param {any} host @param {any} st
 */
function installWait(host, st) {
  const u = st?.update;
  if (u?.outcome !== 'started' || u.error) return null;
  return h(
    'p.small',
    { style: { margin: 0 } },
    `Postbox is installing ${u.version} on ${host.name} now. Remove waits for that install to finish, up to about 7 minutes, then removes it.`,
  );
}

/**
 * Removing stops the host’s turns, then removes Postbox from the host (the daemon deletes ~/.postbox-remote), then
 * forgets the host here. A refusal (409) says why, a turn it can’t stop or a host that didn’t confirm, with the next
 * step, and the host stays. One this computer has no token for can only be forgotten here, and says so.
 * @param {any} host
 */
export const confirmRemove = (host) => {
  const placed = Object.values(S().personas).filter((p) => p.remote?.hostId === host.id && !p.retired);
  const folders = Object.values(S().projects).filter((p) => p.hostFolders?.[host.id]).length;
  const st = S().hostStatus?.[host.id] ?? null;
  // No token here (a failure would be the host’s program missing there, which an install fixes).
  const noToken = st?.state === 'not-installed' && !st.failure;
  const label = noToken ? 'Remove host' : `Remove Postbox from ${host.name}`;
  const status = h('div.ho-remove-result', { role: 'alert' });
  const go = removeGo(host, status, { noToken, label }, () => dlg.close());
  const cancel = h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'Cancel');
  const forgets = `its settings, ${folders ? plural(folders, 'project folder') : 'its project folders'} there, and its token on this computer`;
  const dlg = openDialog({
    title: `Remove ${host.name}?`,
    role: 'alertdialog',
    body: [...removeBody(host, { noToken, placed, forgets }), installWait(host, st), status],
    foot: [cancel, go],
    // Cancel first, as for anything that deletes.
    initialFocus: () => cancel,
    onClose: closeWhenGone(host.id, go, () => dlg.close()),
  });
};
