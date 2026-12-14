// What the author does in the random rooms around one review (review-model.mjs): its updates, as agents send them (#2217).
import { checkAsked, timesAsked } from './review-model-asked.mjs';

/**
 * The author revises, answers, notes or leaves things as they are, in each way an agent sends its threads: the whole
 * list, as the older guide had it, or only what changes, alone or with the block; and now and then the same call twice.
 * @param {any} room  the play (review-model.mjs)
 */
export async function authorUpdates(room) {
  const before = new Map(room.threads().map((/** @type {any} */ t) => [t.id, t.status]));
  const stale = room.chance(50);
  const whole = room.chance(50);
  const all = structuredClone(stale ? room.copy : room.threads()) ?? [];
  /** @type {any[]} what it sends: each thread it changes, or every one */
  let threads = whole ? all : [];
  const changes = (/** @type {any} */ t, /** @type {any} */ with_) => (whole ? Object.assign(t, with_) : threads.push({ id: t.id, ...with_ }));
  const text = room.words1('author');
  const lines = room.lines();
  const how = room.pick(['addresses', 'replies', 'answers', 'rewords', 'adds a line', 'sends back', 'rewords its own', 'notes', 'leaves out', 'renames']);
  const target = all.length ? room.pick(all) : null;
  if (how === 'addresses') for (const t of all) if (room.chance(60)) changes(t, { status: 'resolved' });
  const status = how === 'answers' ? 'resolved' : undefined;
  const says = whole && target ? [...target.comments, { author: '@author', text }] : [{ text }];
  if ((how === 'replies' || how === 'answers') && target) changes(target, { comments: says, ...(status ? { status } : {}) });
  if (how === 'rewords') lines[room.r(lines.length)] = room.words1('line');
  const own = whole ? all.find((/** @type {any} */ t) => t.comments[0].author === '@author') : null;
  if (how === 'rewords its own' && own) own.comments[0].text = text;
  if (how === 'adds a line') lines.splice(room.r(lines.length), 0, room.words1('line'));
  const note = { id: `own-${room.n}`, status: room.pick(['open', 'resolved']), line: 1, comments: [{ author: '@author', text }] };
  if (how === 'notes') threads.push(note);
  if (how === 'leaves out') threads = threads.filter(() => room.chance(50));
  const bare = whole && how !== 'rewords its own' && room.chance(40);
  if (bare) withoutNames(room, threads, (how === 'replies' || how === 'answers') && !stale ? target : null);
  const unread = [...room.said].filter(([, c]) => c.by === 'you' && !c.heard).map(([words]) => words);
  const { revision } = room.item();
  const alone = !whole && !['rewords', 'adds a line', 'renames'].includes(how) && room.chance(60);
  const block = alone ? { id: 'plan', threads } : room.block({ content: lines.join('\n'), threads, ...(how === 'renames' ? { title: text } : {}) });
  const was = {
    statuses: before,
    said: new Map(room.threads().map((/** @type {any} */ t) => [t.id, t.comments.length])),
    revision,
    asked: timesAsked(room),
    block: JSON.stringify(room.item().block),
    owed: Boolean(room.item().unasked?.length),
  };
  const r = await room.tools('author').update_block({ block });
  room.tell(
    `@author ${how}${whole ? '' : ', only what changes'}${bare ? ', with no names' : ''}${stale ? ', from a copy it read before' : ''}${target ? ` (${target.id})` : ''}: ${r.message.slice(0, 110)}`,
  );
  // A refusal gives it the person's answer, whole.
  room.hears(r.message);
  if (!r.ok) return;
  checkAsked(room, was);
  if (unread.length && room.item().revision !== revision) room.breaks('nothing unread revised over', unread.join(', '));
  if (alone && room.item().revision !== revision) room.breaks('threads make no revision', JSON.stringify(threads));
  if ((how === 'replies' || how === 'answers') && target)
    room.says('author', { threadId: target.id, text, status: status ?? (whole ? target.status : undefined) }, before);
  if (added(room, { how, note, own })) room.says('author', how === 'notes' ? { text } : { threadId: own.id, text, status: own.status }, before);
  room.newer(before, (id) => room.set.get(id)?.heard !== false);
  if (how !== 'rewords its own' && room.chance(30)) await sendsAgain(room, block);
}
/**
 * Whether a note, or a reworded comment of its own, is there: nobody starts a comment already resolved, and words alone
 * on another line than the comment's are a new comment under a taken id. @param {any} room @param {any} sent
 */
function added(room, { how, note, own }) {
  if (how === 'notes') return note.status === 'open';
  if (how !== 'rewords its own' || !own) return false;
  const now = room.threads().find((/** @type {any} */ t) => t.id === own.id);
  return own.comments.length > 1 || own.status === 'resolved' || now.line === own.line;
}

/**
 * Copies with no names, as the tool's schema has them. answered: the one the author answers, whose first words it may
 * rephrase, where all of it is still there to tell them by. @param {any} room @param {any[]} threads @param {any} answered
 */
function withoutNames(room, threads, answered) {
  if (answered?.comments.length > 2 && room.chance(50)) answered.comments[0].text = `rephrased: ${answered.comments[0].text}`;
  for (const t of threads) t.comments = t.comments.map((/** @type {any} */ c) => ({ text: c.text }));
}
/** The author makes its last call once more, as after an answer it didn't get: nothing is left to do. @param {any} room @param {any} block */
async function sendsAgain(room, block) {
  const was = JSON.stringify([room.item().block, room.item().revision]);
  const asked = JSON.stringify([...timesAsked(room)]);
  room.tell(`@author sends that again: ${(await room.tools('author').update_block({ block })).message.slice(0, 110)}`);
  if (JSON.stringify([room.item().block, room.item().revision]) !== was || JSON.stringify([...timesAsked(room)]) !== asked)
    room.breaks('twice is once', JSON.stringify(block.threads));
}
