// What an agent can do, once for an agent on this computer and once for one on a host (#2897): a case here passes in
// both places or fails where it broke (designs/architecture/remote-hosts.md, “What the tests show”). Each names the
// host’s fault it would have caught, where there was one.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessionRoute } from '../../server/session-routes.mjs';
import * as arrange from '../arrange.mjs';
import { inBothPlaces } from './both-places.mjs';
import { gone, until } from './host.mjs';

const CHOICE = { id: 'pick', type: 'choice', version: 1, title: 'Pick', fallback: 'Pick one', prompt: 'Which?', options: [{ id: 'a', label: 'A' }] };
/** The calls that failed, by what each said. @param {{ isError: boolean, text: string }[]} answers */
const failed = (answers) => answers.filter((a) => a.isError).map((a) => a.text);

inBothPlaces({
  'is told the message, works in the project’s folder, and answers': async (c) => {
    const start = await c.told('Say how hard you think.');
    assert.ok(start.message.includes('Say how hard you think.'));
    assert.ok(start.cwd.endsWith('/project'), start.cwd);
    const replies = c.items().filter((i) => i.kind === 'agent');
    assert.deepEqual(
      replies.map((i) => [i.status, i.text]),
      [['done', 'high']],
    );
  },

  'goes on in the same session at the next message': async (c) => {
    const first = await c.told('One.');
    const second = await c.told('Two.');
    assert.ok(first.argv.includes('--session-id'));
    assert.ok(second.argv.includes('--resume'));
  },

  'shows a block the person answers, and says under it what came of it': async (c) => {
    assert.deepEqual(failed(await c.call([{ name: 'show_block', args: { block: CHOICE } }])), []);
    const item = await until(() => c.block('pick'), 'the block');
    await c.rt.act(c.t.id, item.id, 'choose', { selected: ['a'] });
    await c.rest();
    const answers = await c.call([{ name: 'update_block', args: { block: { id: 'pick', outcome: 'Went with A.' } } }]); // #854
    assert.deepEqual(failed(answers), []);
    await until(() => c.block('pick').block.outcome === 'Went with A.', 'the outcome');
  },

  'hears why an update was refused': async (c) => {
    // #792, #827: in the call here, and on a host, where the call doesn’t wait, at the next turn.
    const answers = await c.call([{ name: 'update_block', args: { block: { id: 'never-shown', outcome: 'Done.' } } }]);
    const next = await c.told('Go on.');
    assert.match([...failed(answers), next.message].join('\n'), /There’s no block with id never-shown to update/);
  },

  'shows an app from a file in its folder, updates it and retires it': async (c) => {
    writeFileSync(join(c.folder, 'app.js'), 'document.body.textContent = "one";');
    writeFileSync(join(c.folder, 'two.js'), 'document.body.textContent = "two";');
    const shown = await c.call([
      { name: 'show_app', args: { id: 'counter', title: 'Counter', intent: 'See the count.', codePath: 'app.js' } },
      { name: 'update_app', args: { id: 'counter', codePath: 'two.js' } },
    ]);
    assert.deepEqual(failed(shown), []);
    await until(() => c.store.state.apps.counter?.versions[1], 'the second version');
    assert.match(c.store.state.apps.counter.versions[1].code, /two/);
    assert.deepEqual(failed(await c.call([{ name: 'retire_app', args: { id: 'counter', reason: 'Done with it.' } }])), []);
  },

  'reads the conversation, a message and a search of it': async (c) => {
    await c.told('The word is heliotrope.');
    const id = c.items().find((i) => i.text?.includes('heliotrope')).id;
    const answers = await c.call([
      { name: 'read_conversation', args: {} },
      { name: 'read_message', args: { id } },
      { name: 'search_conversation', args: { query: 'heliotrope' } },
    ]);
    assert.deepEqual(failed(answers), []);
    for (const a of answers) assert.match(a.text, /heliotrope/, a.name);
  },

  'opens a file the person attached, where it runs': async (c) => {
    // On a host, a path on this computer would be one the agent can’t open (the UAT’s attachment-laptop-path check).
    const stored = await c.rt.blobs.put(Buffer.from('from the person'));
    c.store.emit('file', { id: 'fi_notes', name: 'notes.txt', type: 'text/plain', size: 15, ...stored, at: Date.now() });
    const start = await c.told('Read it.', [{ fileId: 'fi_notes' }]);
    assert.deepEqual(
      start.files.map((f) => f.text),
      ['from the person'],
    );
    assert.equal(start.files[0].path.includes('/.postbox-remote/'), c.place === 'a host', start.files[0].path);
  },

  'writes an asset and reads it back': async (c) => {
    const wrote = await c.call([
      { name: 'write_asset', args: { name: 'notes.md', text: '# Notes' } },
      { name: 'list_assets', args: {} },
    ]);
    assert.deepEqual(failed(wrote), []);
    const id = /as_\w+/.exec(wrote[1].text)?.[0];
    const [read] = await c.call([{ name: 'read_asset', args: { id } }]);
    assert.match(read.text, /# Notes/);
  },

  'reacts, defines a term and amends its own message': async (c) => {
    await c.told('Hello.');
    const [asked, own] = [c.items().find((i) => i.kind === 'user').id, c.items().find((i) => i.kind === 'agent').id];
    const answers = await c.call([
      { name: 'react', args: { id: asked, emoji: '👍' } },
      { name: 'define_term', args: { term: 'Lag', definition: 'How late an event is.' } },
      { name: 'amend_message', args: { id: own, text: 'medium', reason: 'I misread it.' } },
    ]);
    assert.deepEqual(failed(answers), []);
    assert.ok(c.items().find((i) => i.id === asked).reactions, 'the reaction');
    assert.equal(c.items().find((i) => i.id === own).text, 'medium');
  },

  'schedules a wake and cancels it': async (c) => {
    const [set] = await c.call([{ name: 'schedule_wake', args: { in_minutes: 30, note: 'Look again.' } }]);
    assert.equal(set.isError, false, set.text);
    const id = Object.values(c.store.state.schedules ?? {}).find((/** @type {any} */ s) => s.sessionId === c.se().id)?.id;
    assert.ok(set.text.includes(id), set.text);
    assert.deepEqual(failed(await c.call([{ name: 'cancel_wake', args: { id } }])), []);
  },

  'asks before a command, and runs it once the person allows it': async (c) => {
    const ran = await c.played('allow', async () => c.rt.resolvePermission(c.t.id, (await until(c.card, 'the card', 20_000)).id, 'allow'));
    assert.equal(ran.has('decision').decision.behavior, 'allow');
  },

  'hears that the person refused a command': async (c) => {
    const ran = await c.played('deny', async () => c.rt.resolvePermission(c.t.id, (await until(c.card, 'the card', 20_000)).id, 'deny'));
    assert.equal(ran.has('decision').decision.behavior, 'deny');
  },

  'stops when the person stops it, and works again at the next message': async (c) => {
    // #2081: on a host, what the stopped turn left running refused every later one.
    const ran = await c.played('gate', async (run) => {
      c.rt.resolvePermission(c.t.id, (await until(c.card, 'the card', 20_000)).id, 'allow');
      await until(() => run()?.has('gate'), 'the command to run', 20_000);
      arrange.stopTurn(c.rt, c.se().id);
    });
    assert.ok(ran.has('sigint'));
    await until(() => gone(ran.start.pid), 'the stopped process to go');
    assert.ok((await c.told('Carry on. standin:plain')).message.includes('Carry on.'));
  },

  'answers the agent that asked it': async (c) => {
    // #1538, #1541: whom a reply goes back to is settled where its turn ends, which a host does its own way.
    const lead = c.rt.createPersona({
      handle: `lead-${c.t.id
        .slice(-4)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, 'x')}`,
      backend: 'mock',
    });
    await sessionRoute(c.rt, `/api/threads/${c.t.id}/agents`, 'POST', { personaId: lead.id });
    const asker = arrange.agentIn(c.rt, c.t.id, lead.handle);
    arrange.wake(c.rt, asker.id, 'coder', 'How hard do you think?');
    await c.rest();
    await until(() => c.rt.delivery.inbox(asker.id).some((e) => e.from === 'coder'), 'the answer to reach the asker');
    await c.rt.deletePersona(lead.id); // or the two thank each other for as long as the file runs
  },
});
