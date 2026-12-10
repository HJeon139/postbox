import * as arrange from '../arrange.mjs';

export const TURNS = 300;
export const COMMANDS = 6;

/** @param {Awaited<ReturnType<typeof import('./postbox.mjs').startPostbox>>} app */
export function seedCostRoom(app) {
  const { rt, store } = app;
  store.emit('project', { id: 'pr_cost', name: 'Cost', folder: app.root });
  const p = rt.createPersona({ handle: 'builder' });
  const conv = rt.createThread({ projectId: 'pr_cost', title: 'A long day', personaIds: [p.id] }).id;
  const se = arrange.agentIn(rt, conv);
  const base = { threadId: conv, sessionId: se.id, handle: se.handle };
  const add = (entry) => store.emit('work.add', { convId: conv, entry: { ...base, at: 1, ...entry } });
  for (let f = 0; f < 30; f++)
    add({
      kind: 'file',
      id: `wf_${f}`,
      path: `${app.root}/src/f${f}.js`,
      rel: `src/f${f}.js`,
      existed: true,
      added: 3,
      deleted: 1,
      handles: [se.handle],
      lastHandle: se.handle,
    });
  add({
    kind: 'file',
    id: 'wf_live_change',
    rel: 'src/older.js',
    path: `${app.root}/src/older.js`,
    existed: true,
    added: 3,
    deleted: 1,
    handles: [se.handle],
    lastHandle: se.handle,
  });
  for (let t = 0; t < TURNS; t++) {
    const turnId = `tu_${t}`;
    add({ kind: 'turn', id: turnId, turnId, startedAt: 1, status: 'done', ms: 2000, toolCalls: COMMANDS + 2 });
    add({ kind: 'change', id: `wd_${t}`, turnId, fileId: `wf_${t % 30}`, added: 2, deleted: 1 });
    for (let c = 0; c < COMMANDS; c++)
      add({ kind: 'command', id: `wc_${t}_${c}`, turnId, command: `npm test -- part ${c}`, startedAt: 1, state: 'done', exit: 0 });
    add({ kind: 'read', id: `wg_${t}`, turnId, tool: 'Read', what: 'README.md' });
    arrange.post(rt, conv, {
      kind: 'agent',
      sessionId: se.id,
      personaId: se.personaId,
      handle: se.handle,
      text: `Turn ${t} is done.`,
      status: 'done',
      turnId,
      work: 'Worked',
    });
  }
  return conv;
}
