// Vary payloads as well as event order. A short ID pool lets a run create, revisit and remove the same records.

const pick = (draw, values) => values[draw(values.length)];
const sha = (letter) => letter.repeat(64);

function versionOf(s, id, draw, at) {
  const asset = s.assets?.[id];
  if (!asset) return null;
  const v = asset.versions.length + 1;
  const hash = sha(pick(draw, 'abc'));
  const before = asset.versions.filter((version) => version.sha256 && !version.pruned);
  const pruned = pick(draw, before);
  return {
    id,
    version: { v, sha256: draw(4) ? hash : null, size: 1, type: 'text/plain', isText: true, author: 'dev', at, base: v - 1 || null, op: `op-${at}` },
    prunes: pruned && draw(2) ? [pruned.v] : [],
    released: draw(2) ? [hash] : [],
  };
}

const removed = {
  thread: ['t', 't2'],
  session: ['se', 'se2'],
  app: ['a', 'a2'],
  persona: ['pe', 'pe2'],
  project: ['p', 'p2'],
  quota: ['claude-code', 'codex'],
};

function varyingItems(s, type, d, draw, at) {
  switch (type) {
    case 'item.add':
      d.item = { ...d.item, kind: 'agent', id: `item-${at}` };
      break;
    case 'item.move':
    case 'item.text':
    case 'item.patch':
      d.id =
        pick(
          draw,
          (s.items[d.threadId] ?? []).filter((item) => item.kind !== 'moved' && !item.activity?.archived),
        )?.id ?? 'missing-item';
      if (type === 'item.move') d.stub = { ...d.stub, id: `moved-${at}`, itemId: d.id };
      if (type === 'item.patch') {
        d.activityStep.id = pick(draw, ['st', 'st2', 'st3']);
        d.activityStep.input = `Step ${at}`;
        d.foldSteps = draw(2) === 0;
      }
      break;
    case 'entry.add':
    case 'entry.put':
      d.entry = { ...d.entry, id: pick(draw, ['en', 'en2', 'en3']), at };
      break;
    case 'work.add':
      d.entry.id = `work-${at}`;
      break;
  }
}

function varyingClockAndApp(type, d, draw, turn) {
  switch (type) {
    case 'clock.paused':
    case 'clock.expired':
    case 'clock.ended':
      d.stopping = draw(2) ? [turn] : [];
      break;
    case 'clock.stopped':
      d.turn = turn;
      if (draw(2)) Object.assign(d, { forced: true, why: 'The host disconnected.' });
      break;
    case 'app.notes.read':
      d.count = draw(3);
      break;
    case 'app':
    case 'app.note':
    case 'app.notes.dropped':
    case 'app.publish':
      d.id = pick(draw, ['a', 'a2']);
      break;
  }
}

export function snapshotEvent(s, types, fixtures, draw, at) {
  const type = pick(draw, types);
  const d = structuredClone(fixtures[type]);
  const threadId = pick(draw, ['t', 't2', 't3']);
  const sessionId = pick(draw, ['se', 'se2', 'se3']);
  const assetId = pick(draw, ['as', 'as2', 'as3']);
  const turn = pick(draw, ['ht1', 'ht2']);
  if (Object.hasOwn(d, 'threadId')) d.threadId = threadId;
  if (Object.hasOwn(d, 'sessionId')) d.sessionId = sessionId;
  if (Object.hasOwn(d, 'at')) d.at = at;

  switch (type) {
    case 'glossary':
      d.entry.definition = `Definition ${at}`;
      break;
    case 'schedule':
      d.id = pick(draw, ['sc', 'sc2']);
      d.removed = draw(2) === 0;
      break;
    case 'remove':
      d.kind = pick(draw, Object.keys(removed));
      d.id = pick(draw, removed[d.kind]);
      break;
    case 'host':
    case 'host.status':
    case 'host.forget':
      d.id = pick(draw, ['h', 'h2', 'h3']);
      if (type === 'host') d.removed = draw(3) === 0;
      if (type === 'host.status' && !draw(2)) d.status = null;
      if (type === 'host.forget') {
        if (draw(2)) d.stop = { ...d.stop, turn, at };
        else {
          delete d.stop;
          delete d.add;
          d.drop = ['pe_1'];
          d.stopEnded = turn;
        }
      }
      break;
    case 'asset':
      d.id = assetId;
      d.name = pick(draw, ['a.md', 'b.md', 'c.md']);
      break;
    case 'asset.version': {
      const data = versionOf(s, assetId, draw, at);
      return data && [type, data];
    }
    case 'asset.released':
      d.hashes = [sha(pick(draw, 'abc'))];
      break;
  }
  varyingItems(s, type, d, draw, at);
  varyingClockAndApp(type, d, draw, turn);
  return [type, d];
}
