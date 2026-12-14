// What needs you while a host’s turn is replayed (#2294). The link to the host gives up during a turn another agent
// woke, so its reply is lost and needs you; once the host is back, the turn is replayed from its start, and the lost
// reply is replaced, which the transcript doesn’t draw. “Next that needs you” still counted it, and led to nothing,
// until the turn ended; and a question asked meanwhile wasn’t counted. Over the fake host manager of
// tests/browser/remote-hosts.mjs, through the runtime’s own lost link and attach.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { startRemote } from './remote-hosts.mjs';

/** @type {Awaited<ReturnType<typeof startRemote>>} */
let s;
let host;
let thread;
let coder;
let lead;
/** What @coder’s running turn waits for: the test ends it, fails it, or has it ask. @type {any} */
let turn;

const QUESTION = {
  id: 'keep-folder',
  type: 'choice',
  version: 1,
  title: 'Keep the steady folder?',
  fallback: 'Keep the steady folder?',
  options: [
    { id: 'keep', label: 'Keep it' },
    { id: 'drop', label: 'Delete it' },
  ],
};

test.beforeAll(async () => {
  s = await startRemote('needs-replayed');
  const { rt, store } = s.app;
  arrange.withAdapter(rt, {
    name: 'claude-code',
    capabilities: arrange.capabilitiesOf(rt, 'claude-code'),
    async folderFor() {
      return s.app.root;
    },
    async deliver(session, message, ctx) {
      if (session.handle !== 'coder') return;
      ctx.text(message.attach ? 'Run 1 of 6, replayed from the start.' : 'Run 1 of 6.');
      await new Promise((end, fail) => {
        turn = { end, fail, replay: Boolean(message.attach), ask: () => ctx.tools.show_block({ block: QUESTION }) };
      });
    },
  });
  store.emit('project', { id: 'pr_replay', name: 'Replay', folder: s.app.root });
  host = rt.addHost({ name: 'host.example.com' });
  s.hosts.set(host.id, status('connected'));
  const ids = [
    rt.createPersona({ handle: 'lead', backend: 'claude-code' }).id,
    rt.createPersona({ handle: 'coder', backend: 'claude-code', remote: { hostId: host.id } }).id,
  ];
  thread = rt.createThread({ projectId: 'pr_replay', title: 'Steady runs', personaIds: ids });
  [lead, coder] = ['lead', 'coder'].map((handle) => arrange.agentIn(rt, thread.id, handle));
});
test.afterAll(async () => {
  turn?.end();
  await s?.app.stop();
});
failOnPageErrors(test);

const session = () => s.app.store.state.sessions[coder.id];
const status = (state, turns = []) => ({
  state,
  failure: null,
  lastHeard: Date.now(),
  name: 'host.example.com',
  welcome: {
    version: '0.10.0',
    home: '/home/user',
    node: null,
    harnesses: [{ name: 'claude-code', path: '/usr/bin/claude', version: '2.1.300' }],
    problems: [],
    turns,
  },
});

test('#2294 the lost reply isn’t what needs you once its turn is replayed, and a question asked meanwhile is', async ({ page }) => {
  const { app, hosts } = s;
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const next = page.locator('#next-needs');
  const link = hosts.link(host.id);

  // @lead wakes @coder, whose turn runs on the host until the link gives up.
  arrange.wake(app.rt, lead.id, 'coder', 'Run the script six times.');
  await expect(page.getByText('Run 1 of 6.')).toBeVisible();
  await expect.poll(() => Boolean(turn && session().remoteTurn?.turn)).toBe(true);
  const hostTurn = session().remoteTurn.turn;
  link.emit('message', { type: 'started', turn: hostTurn });
  link.connected = false;
  hosts.set(host.id, status('disconnected'));
  turn.fail(new Error('The connection to host.example.com gave up.'));
  await expect(page.getByRole('alert').filter({ hasText: 'Lost: Postbox can’t reach host.example.com' })).toBeVisible();
  await expect(next, 'the lost reply needs you').toBeEnabled();

  // The host is back, and still has the turn: it’s replayed, and the lost reply is gone from the page.
  link.connected = true;
  hosts.set(host.id, status('connected', [{ turn: hostTurn, state: 'running' }]));
  await expect(page.getByText('Run 1 of 6, replayed from the start.')).toBeVisible();
  await expect(page.getByText('Lost: Postbox can’t reach')).toHaveCount(0);
  expect(arrange.running(app.rt, coder.id), 'the replay still runs').toBe(true);
  await expect(next, 'nothing on the page needs you').toBeDisabled();

  // It asks you something while it goes on: that is what needs you, and where the control goes.
  turn.ask();
  await expect(next, 'the question is counted').toBeEnabled();
  expect(arrange.running(app.rt, coder.id), 'the turn still runs').toBe(true);
  await next.click();
  const question = page.locator('#main > .item').filter({ hasText: 'Keep the steady folder?' });
  await expect(question).toHaveClass(/arrived/);
  await expect(question).toBeInViewport();
  expect(await question.evaluate((n) => n.contains(document.activeElement)), 'focus is on the question').toBe(true);
  turn.end();
  await expect.poll(() => session().state).toBe('needs');
});
