// This computer’s git, checked as Postbox starts and when a host is added (#2689): below 2.48 a temporary agent can’t
// move to a host or back, and the person learned it only at the first start. Each host’s status carries it, so the
// Hosts tab says it beside the host’s own.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { hereGitProblem } from '../server/remote/here-git.mjs';
import { Hosts } from '../server/remote/host-service.mjs';

test('#2689 this computer’s git older than 2.48 is named with what to run on macOS, and only its version', () => {
  const p = hereGitProblem({ version: '2.39.5 (Apple Git-154)' }, 'darwin');
  assert.equal(p?.code, 'old-git-here');
  assert.match(p.message, /^This computer’s git is 2\.39\.5; a temporary agent can move between this computer and another only with git 2\.48 or newer\./);
  assert.match(p.message, /Update Apple’s command line tools in Software Update, or install git with Homebrew: `brew install git`\./);
  assert.doesNotMatch(p.message, /Apple Git|git-scm/, 'only the version, and no installer that’s gone');
  assert.match(p.message, /checks again when it starts or a host is added/);
  assert.match(hereGitProblem({ version: '2.43.0' }, 'linux')?.message ?? '', /Install git 2\.48 or newer\./);
  assert.match(hereGitProblem({ version: null }, 'darwin')?.message ?? '', /^git didn’t run on this computer.*`xcode-select --install`/);
  assert.equal(hereGitProblem({ version: '2.48.0' }, 'darwin'), null);
  assert.equal(hereGitProblem({ version: '2.54.0 (Apple Git-157)' }, 'darwin'), null, 'current command line tools are new enough');
});

/** Hosts with one host the manager knows, and a git here that answers `said`. @param {{ version?: string, error?: string }} said */
function hostsWith(said) {
  const events = new EventEmitter();
  const state = { hosts: { h1: { id: 'h1', name: 'robin@build.example' } }, hostStatus: /** @type {Record<string, any>} */ ({}) };
  const store = {
    state,
    emit: (/** @type {string} */ type, /** @type {any} */ data) => {
      if (type === 'host.status') state.hostStatus[data.id] = data.status;
      if (type === 'host') Object.assign(state.hosts, { [data.id]: data });
    },
    subscribe: () => {},
  };
  const manager = Object.assign(events, { status: () => ({ state: 'connected', welcome: null, lastHeard: 1 }) });
  const hosts = new Hosts(/** @type {any} */ ({ store, personas: {}, running: {}, hostTurns: { onStopEnded: () => {} }, hosts: manager }));
  let asked = 0;
  hosts.gitVersion = async () => {
    asked++;
    return said;
  };
  return { hosts, state, asks: () => asked };
}

test('#2689 each host’s status carries this computer’s git once it’s read at start, and again when a host is added', async () => {
  const { hosts, state, asks } = hostsWith({ version: '2.39.5' });
  hosts.watch();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(asks(), 0, 'not read before Postbox listens: a start that fails at the port leaves no git running (#367)');
  await hosts.checkHereGit();
  assert.equal(asks(), 1, 'read once, as index.mjs asks when it listens');
  assert.match(state.hostStatus.h1?.hereGit?.message ?? '', /This computer’s git is 2\.39\.5/);
  hosts.gitVersion = async () => ({ version: '2.50.1' });
  await hosts.checkHereGit();
  assert.equal(state.hostStatus.h1?.hereGit, null, 'cleared once it’s new enough');
  let readAgain = false;
  hosts.gitVersion = async () => {
    readAgain = true;
    return { version: '2.39.5' };
  };
  const added = hosts.add({ name: 'robin@gpu.example' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(readAgain, true, 'read again when a host is added');
  assert.match(state.hostStatus[added.id]?.hereGit?.message ?? '', /2\.39\.5/);
});
