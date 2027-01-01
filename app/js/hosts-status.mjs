// A host’s status on its card in the Hosts tab (app/js/hosts.mjs): its connection in words, when Postbox last heard
// from it, what to do about a failure (the command to run in a terminal, Reconnect, Install, Take over), how its
// newest automatic install stands (#464-b2b), what its daemon found there, with its warnings and whether each harness
// is signed in (#1608), and the deleted agents’ memory it still has to remove (#491).

import { usernsAdvice } from '/shared/host-userns.mjs';
import { api, S } from './client.mjs';
import { ago, fill, h, icon } from './dom.mjs';
import { loginCommand, signInOf } from './host-signins.mjs';
import { confirmInstall, confirmTakeover } from './hosts-confirm.mjs';
import { openEditor } from './hosts-editor.mjs';
import { foundViaLogin, loginLookupView } from './hosts-login.mjs';
import { command, commandsIn, withCode } from './hosts-parts.mjs';
import { updateShown } from './keep-updated.mjs';
import { ended, hold, waitForStep } from './step-hold.mjs';
import { keepFocus, say, toast } from './ui.mjs';

/** How each connection state reads; the text says it, never the color alone. */
const STATES = {
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  disconnected: 'Disconnected',
  failed: 'Failed',
  'not-installed': 'Not installed',
};

/** The harnesses a host’s daemon looks for, with the setting that names each one’s path, or null for one with none. */
const HARNESSES = {
  'claude-code': ['Claude Code', 'claudePath'],
  'kiro-cli': ['Kiro CLI', 'kiroPath'],
  codex: ['Codex', 'codexPath'],
  'antigravity-cli': ['Antigravity CLI', null],
};

/** What a harness’s card line adds of its sign-in (#1608): nothing when the host couldn’t tell, or hasn’t said. */
const SIGN_IN_WORDS = /** @type {Record<string, string>} */ ({ 'signed-in': '. Signed in', 'signed-out': '. Not signed in' });

/** The failures whose own action is Install… or Reinstall…, which a failed automatic install’s Install… stands for. */
const INSTALL_KINDS = new Set(['not-installed', 'version', 'bad-token']);

/**
 * The deleted agents whose memory this host still has to be asked to remove (#491): asked when Postbox next connects
 * there with this version on the host, so a host that’s off, or runs an older Postbox, keeps any until then, and the
 * person sees so.
 * @param {any} host
 */
const owedView = (host) => {
  const n = S().hostForgets?.[host.id]?.length ?? 0;
  if (!n) return null;
  // Every host owes every deleted agent, wherever it ran, so this says what Postbox still has to ask, not what’s there.
  const whose = n === 1 ? 'a deleted agent' : `${n} deleted agents`;
  return h(
    'p.small.dim',
    `Postbox still has to ask this host to remove any memory ${whose} left here. It asks the next time it connects, once the host runs this version.`,
  );
};

/** Repaints one host’s status, leaving its editor alone. @param {import('./hosts.mjs').Panel} p @param {string} id */
export const paintStatus = (p, id) => {
  const el = p.root.querySelector(`[data-status="${CSS.escape(id)}"]`);
  const host = S().hosts?.[id];
  // Its row in the list says it in a line, whether or not its card is the one showing.
  const line = p.root.querySelector(`[data-row-status="${CSS.escape(id)}"]`);
  if (line && host) line.textContent = statusLine(host);
  if (!el || !host) return;
  keepFocus(/** @type {HTMLElement} */ (el), () => fill(/** @type {HTMLElement} */ (el), ...statusView(p, host)));
};

/** A host’s status in a line, for its row in the list: its state and when it was last heard from. @param {any} host */
export const statusLine = (host) => {
  const st = S().hostStatus?.[host.id] ?? null;
  return `${STATES[st?.state ?? null] ?? 'Not connected yet'} · ${st?.lastHeard ? `Last heard from ${ago(st.lastHeard)}` : 'Not heard from yet'}`;
};

/** @param {import('./hosts.mjs').Panel} p @param {any} host */
export const statusView = (p, host) => {
  const st = S().hostStatus?.[host.id] ?? null;
  const state = st?.state ?? null;
  const heard = st?.lastHeard ? `Last heard from ${ago(st.lastHeard)}` : 'Not heard from yet';
  return [
    h(
      'div.row-flex.wrap',
      { style: { gap: '8px' } },
      h(`span.status-tag${state === 'connected' ? '.ok' : ''}`, state === 'failed' ? icon('warn', 'i-sm') : null, STATES[state] ?? 'Not connected yet'),
      h('span.small.dim', heard),
    ),
    updateView(host, st),
    owedView(host),
    linkView(p, host, st),
    st?.welcome ? welcomeView(host, st.welcome) : null,
    // This computer’s git, too old to move work to this host (#2689), whether or not the host is connected.
    st?.hereGit ? problemView(host, st.hereGit) : null,
  ];
};

/**
 * The link’s failure, or what its state means, unless a failed automatic install already offers its Install…: one
 * Install… on the card, beside the install’s failure.
 * @param {import('./hosts.mjs').Panel} p @param {any} host @param {any} st
 */
const linkView = (p, host, st) => {
  const state = st?.state ?? null;
  const failure = st?.failure && state !== 'connected' ? st.failure : null;
  const offersInstall = failure ? INSTALL_KINDS.has(failure.kind) : state === 'not-installed';
  if (offersInstall && updateShown(st) === 'failed') return null;
  return failure ? failureView(p, host, failure) : stateNote(host, state);
};

/** What the card says of an automatic install under way or done, by keep-updated.mjs’s state. */
const UPDATE_LINES = {
  installing: (/** @type {string} */ version) => `Installing Postbox ${version}…`,
  installed: (/** @type {string} */ version) => `Postbox installed ${version} here by itself`,
  reinstalled: (/** @type {string} */ version, /** @type {string} */ name) =>
    `Postbox wasn’t on ${name} any more, so it installed ${version} there again and made a new token. Turns that ran there before are gone.`,
};

/**
 * How the host’s newest automatic install stands (keep-updated.mjs): under way, installed by itself, or failed, with
 * Install… beside it. Never a token. A failure’s reason can name a path on this computer when ssh couldn’t start: the
 * same words Install… shows, on the person’s own machine.
 * @param {any} host @param {any} st
 */
const updateView = (host, st) => {
  const shown = updateShown(st);
  if (shown === 'failed') return updateFailure(host, st.update);
  const line = shown ? UPDATE_LINES[shown] : null;
  return line ? h('p.small.ho-update', { dataset: { update: shown }, style: { margin: 0 } }, line(st.update.version, host.name)) : null;
};

/**
 * A failed automatic install, with Install… beside it: why (update.error), the installer’s own failure as Install…
 * would show it, or why Postbox couldn’t note the install. A status without it (after a restart, or an error that
 * isn’t the installer’s) says to install by hand to see why.
 * @param {any} host @param {any} update
 */
const updateFailure = (host, update) => {
  const why = update.error ?? `Postbox couldn’t install ${update.version} here by itself. Install it yourself to see why.`;
  return h(
    'div.callout.warn.ho-update',
    { dataset: { update: 'failed' } },
    icon('warn'),
    h(
      'div.grow',
      h('p', { style: { margin: 0, overflowWrap: 'anywhere' } }, why),
      h('div.row-flex.wrap', { style: { marginTop: '8px' } }, installButton(host, 'Install…')),
    ),
  );
};

/** What a state without a failure means, and the action it takes. @param {any} host @param {string|null} state */
const stateNote = (host, state) => {
  if (state === 'not-installed')
    return h(
      'div.callout.warn',
      icon('warn'),
      h(
        'div.grow',
        h('p', { style: { margin: 0 } }, `Postbox’s host program isn’t installed on ${host.name} yet. Install it before an agent runs there.`),
        h('div.row-flex.wrap', { style: { marginTop: '8px' } }, installButton(host, 'Install…')),
      ),
    );
  if (state === 'reconnecting')
    return h(
      'div.row-flex.wrap',
      h('p.small', { style: { margin: 0 } }, 'Postbox is connecting, and tries again on its own while a turn runs or a prompt waits.'),
      retryButton(host, 'Retry now'),
    );
  if (state === 'disconnected' || !state) return h('p.small.dim', { style: { margin: 0 } }, 'Postbox connects when an agent’s turn there needs it.');
  return null;
};

/** @param {import('./hosts.mjs').Panel} p @param {any} host @param {{ kind: string, message: string, next: string|null }} f */
const failureView = (p, host, f) => {
  const actions = [];
  // What only you can fix in a terminal: the command to run there, then reconnect.
  const commands = f.kind === 'sign-in' || f.kind === 'host-key' ? commandsIn(f.next ?? '') : [];
  if (f.kind === 'sign-in' || f.kind === 'host-key') actions.push(retryButton(host, 'Reconnect'));
  else if (f.kind === 'not-installed' || f.kind === 'version') actions.push(installButton(host, 'Install…'));
  else if (f.kind === 'bad-token') actions.push(installButton(host, 'Reinstall…'));
  else if (f.kind === 'no-node')
    actions.push(
      h('button.btn.sm', { type: 'button', id: `ho-${host.id}-set-node`, onclick: () => openEditor(p, host, 'nodePath') }, 'Set Node’s path'),
      retryButton(host, 'Reconnect'),
    );
  else if (f.kind === 'busy')
    actions.push(h('button.btn.sm', { type: 'button', id: `ho-${host.id}-takeover`, onclick: () => confirmTakeover(host) }, 'Take over…'));
  else actions.push(retryButton(host, 'Retry now'));
  return h(
    'div.callout.ho-failure',
    { dataset: { kind: f.kind } },
    icon('warn'),
    h(
      'div.grow',
      { style: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 } },
      h('b', { style: { overflowWrap: 'anywhere' } }, f.message),
      f.next ? h('p', { style: { margin: 0, overflowWrap: 'anywhere' } }, withCode(f.next)) : null,
      commands.length
        ? h('p.small.dim', { style: { margin: 0 } }, commands.length === 1 ? 'Run this in a terminal:' : 'Run these in a terminal, in order:')
        : null,
      commands.map(command),
      h('div.row-flex.wrap', actions),
    ),
  );
};

/**
 * What the host’s daemon found there, whether each harness found is signed in (#1608), and what it warns about.
 * @param {any} host @param {any} w
 */
const welcomeView = (host, w) => {
  const facts = [h('dt', 'Node'), h('dd', w.node ? `${w.node.version} at ${w.node.path}` : 'Not reported')];
  const signedOut = [];
  for (const [name, [label, setting]] of Object.entries(HARNESSES)) {
    const x = (w.harnesses ?? []).find((/** @type {any} */ y) => y.name === name);
    const signIn = x?.path ? signInOf(host.id, name) : null;
    if (signIn === 'signed-out') signedOut.push([name, label]);
    facts.push(
      h('dt', label),
      h(
        'dd',
        { style: { overflowWrap: 'anywhere' } },
        x?.path
          ? `${x.version ?? 'Version unknown'} at ${x.path}${foundViaLogin(x) ? ', found through your login shell' : ''}${SIGN_IN_WORDS[signIn ?? ''] ?? ''}`
          : `Not found${x?.looked?.length ? `. The daemon looked in ${x.looked.join(', ')}` : ''}. Install it there${setting ? ', or set its path in this host’s settings' : ''}.`,
      ),
    );
  }
  return [
    h('dl.facts.ho-found', { 'aria-label': `What Postbox found on ${host.name}` }, facts),
    loginLookupView(w),
    signedOut.map(([name, label]) => signedOutView(host, name, label)),
    (w.problems ?? []).map((/** @type {{ code: string, message: string }} */ p) => problemView(host, p)),
  ];
};

/**
 * A harness the host says isn’t signed in (#1608), with the command that signs it in there: found here, before an
 * agent’s turn there stops on it.
 * @param {any} host @param {string} name @param {string} label
 */
const signedOutView = (host, name, label) =>
  h(
    'div.callout.warn.ho-signin',
    { dataset: { harness: name } },
    icon('warn'),
    h(
      'div.grow',
      { style: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 } },
      h('b', `${label} isn’t signed in on ${host.name}`),
      h(
        'p',
        { style: { margin: 0 } },
        `An agent’s turn there would stop until it is. Run this on ${host.name}; Postbox asks again when it next connects or a turn starts there.`,
      ),
      command(/** @type {string} */ (loginCommand(name))),
    ),
  );

/** The problems whose words are all Postbox’s own, so a backtick in one marks a command to copy (#2689). Another can quote a program’s error, where it’s a quote mark. */
const NAMES_COMMANDS = new Set(['old-git', 'old-git-here']);

/** @param {any} host @param {{ code: string, message: string }} p */
const problemView = (host, p) => {
  const callout = (...details) =>
    h(
      'div.callout.warn.ho-problem',
      { dataset: { code: p.code } },
      icon('warn'),
      h('div.grow', { style: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 } }, details),
    );
  const explanation = (text) => h('p', { style: { margin: 0, overflowWrap: 'anywhere' } }, text);
  // Only local advice may supply an administrator command, never the host’s message or paths.
  const advice = usernsAdvice(p.code);
  if (advice) {
    if (!advice.command) return callout(explanation(advice.reason));
    const profile = command(advice.command);
    profile.style.whiteSpace = 'pre-wrap';
    return callout(
      h('b', advice.reason),
      explanation(
        `You decide whether to loosen this restriction. To install AppArmor profiles just for the affected programs, start /bin/sh on ${host.name} first, then run this script with administrator rights.`,
      ),
      profile,
      h('p.small.dim', { style: { margin: 0, overflowWrap: 'anywhere' } }, advice.broader),
    );
  }
  if (p.code === 'no-linger')
    return callout(
      h('b', `Turns on ${host.name} end when your last session there does`),
      explanation(
        `Lingering is off for your user on ${host.name}, so systemd ends its turns when you log out of your last session there. To keep them running, turn lingering on: run this on ${host.name}.`,
      ),
      command('loginctl enable-linger'),
    );
  return callout(
    explanation(NAMES_COMMANDS.has(p.code) ? withCode(p.message) : p.message),
    // A command it names in backticks, such as how to install a newer git (#2689), to copy.
    NAMES_COMMANDS.has(p.code) ? commandsIn(p.message).map(command) : null,
  );
};

/**
 * Retry now or Reconnect, a step on the host (#2835): held while the host’s install, removal or takeover is on its
 * way, saying what that step is doing, and those wait for it in turn, until it’s answered.
 * @param {any} host @param {string} label
 */
const retryButton = (host, label) => {
  const b = h(
    'button.btn.sm',
    {
      type: 'button',
      id: `ho-${host.id}-retry`,
      onclick: () => {
        if (!hold(host.id, b)) return;
        api(`/api/hosts/${host.id}/retry`, { takeover: false })
          .then(
            () => say(`Connecting to ${host.name}`),
            (e) => toast({ title: `Couldn’t connect to ${host.name}`, text: [e.message, e.next].filter(Boolean).join(' '), level: 'blocking' }),
          )
          .finally(() => ended(host.id));
      },
    },
    icon('retry', 'i-sm'),
    label,
  );
  return waitForStep(host.id, b);
};

/** @param {any} host @param {string} label */
const installButton = (host, label) => h('button.btn.sm.send', { type: 'button', id: `ho-${host.id}-install`, onclick: () => confirmInstall(host) }, label);
