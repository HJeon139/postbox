// A random room around one review (#2215, #2216): its author, two reviewers and the person act in any order, on copies
// they read before, in the middle of each other's turns, over held commits, restarts and Stops, and a model of what each
// said and set checks what must always hold. play(seed) plays one room, the same each time, and returns the invariants it
// broke, by name, with the story so far. tests/review-model.test.mjs plays fixed seeds; to look further:
// node tests/review-model.mjs 1 2000
import { pathToFileURL } from 'node:url';
import { formatMessage } from '../server/adapters/guide.mjs';
import { sendEntryNow } from '../server/entry-queue.mjs';
import * as arrange from './arrange.mjs';
import { HANDLES, ModelRoom } from './review-model-room.mjs';

/** What must always hold, and what it protects. */
export const INVARIANTS = {
  'said once': 'a comment anyone said is on the review once: never lost, never doubled',
  'on its text': 'a thread on a line is on the words it was said of, or outdated',
  'their status stands': 'a status the person set stays until someone newer changes it, or the author has heard it',
  'a reply reopens': 'a reply in a resolved or outdated thread, by anyone, opens it',
  'nothing unread revised over': 'the author never revises over an answer of the person’s it hasn’t been given',
  'heard once': 'the author hears each send and each review: once, and at least once across a restart',
  'no empty turn': 'no turn starts for a re-review with nothing in it for its reviewer',
  'goes quiet': 'once everyone stops, every turn ends and nothing waits',
  'their status heard': 'the author hears each status the person set, by its next turn',
};
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

class Play extends ModelRoom {
  /** @param {number} seed */
  constructor(seed) {
    super(seed);
    /** @type {{ name: string, what: string }[]} */
    this.broken = [];
    /** @type {Map<string, { by: string, heard: number, told: boolean }>} every comment, by its own text; told: its author was told it went unheard */
    this.said = new Map();
    /** @type {Map<string, string>} the words each thread is on */
    this.words = new Map();
    /** @type {Map<string, { status: string, heard: boolean }>} the statuses the person set that still are the thread's */
    this.set = new Map();
    this.quiet = false;
    this.restarted = false;
  }
  breaks(/** @type {keyof typeof INVARIANTS} */ name, /** @type {string} */ what) {
    this.broken.push({ name, what });
  }

  // ── A turn ──
  /** @param {any} s @param {any} m @param {any} ctx */
  async turn(s, m, ctx) {
    const said = formatMessage(m);
    this.tell(`  (${s.handle}’s turn: ${m.event?.action ?? m.kind})`);
    if (s.handle === 'author') this.authorHears(m, said);
    if (m.event?.action === 'rereview') this.checkRereview(m.event);
    if (!this.quiet && this.chance(50)) await new Promise((r) => this.turns.push(() => r(undefined)));
    if (ctx.signal.aborted) {
      if (s.handle === 'author') this.copy = null;
      return;
    }
    for (let k = 0; k < 2 && !this.quiet; k++) if (this.chance(50)) this.act(s.handle);
    if (s.handle === 'author') this.copy = null;
    if (m.kind !== 'event') await ctx.text('ok');
  }
  /** @param {any} m @param {string} text */
  authorHears(m, text) {
    this.copy = structuredClone(this.threads());
    // What its turn is about, without the room's catch-up after it, which shows the block again.
    const events = [...(m.earlier ?? []), ...(m.event ? [m.event] : [])];
    this.hears(JSON.stringify(events.map((e) => e.values?.comments ?? [])));
    // Two notices can read the same, the older one heard and the newer still waiting.
    const waiting = new Set(this.rt.delivery.waiting(this.ids.author).map((/** @type {any} */ e) => e.about?.threadId));
    for (const [id, s] of this.set)
      if (!waiting.has(id) && text.includes(`${s.status === 'resolved' ? 'resolved' : 'reopened'} ${id} on your review`)) s.heard = true;
  }
  /** @param {string} text */
  hears(text) {
    for (const [words, c] of this.said) if (c.by !== 'author' && text.includes(words)) c.heard++;
  }
  /** @param {any} event */
  checkRereview({ revision, values: { reviewed, threads } }) {
    if (revision <= reviewed && threads.every((/** @type {any} */ t) => t.status === 'open'))
      this.breaks('no empty turn', `${threads.length} threads, none to settle`);
  }

  // ── What each may do ──
  /** @param {string} handle */
  act(handle) {
    if (this.item().closed) return;
    if (handle === 'author') this.copy && this.authorUpdates();
    else this.reviewerReviews(handle);
    this.check();
  }

  /** @param {string} handle */
  reviewerReviews(handle) {
    const before = new Map(this.threads().map((/** @type {any} */ t) => [t.id, t.status]));
    const mine = this.threads().filter((/** @type {any} */ t) => t.comments[0].author === `@${handle}`);
    const any = this.threads().length ? this.pick(this.threads()).id : undefined;
    const own = mine.length ? this.pick(mine).id : any;
    const text = this.words1(handle);
    const verdict = this.pick(['comment', 'approve', 'request_changes']);
    const asks = [{ comments: [{ line: 1 + this.r(this.lines().length), text }] }, { verdict }, { verdict, comments: [{ line: 1, text }] }];
    const args = /** @type {any} */ (
      this.pick(any ? [...asks, { comments: [{ threadId: any, text }] }, { resolve: [own] }, { reopen: [own] }, { resolve: [any] }] : asks)
    );
    const r = this.tools(handle).review_block({ blockId: 'plan', ...args });
    this.tell(`@${handle} reviews ${JSON.stringify(args)}${r.ok ? '' : `: refused, ${r.message.slice(0, 70)}`}`);
    if (!r.ok) return;
    if (args.comments) this.says(handle, args.comments[0], before);
    this.newer(before);
  }

  authorUpdates() {
    const before = new Map(this.threads().map((/** @type {any} */ t) => [t.id, t.status]));
    const stale = this.chance(50);
    let threads = structuredClone(stale ? this.copy : this.threads()) ?? [];
    const text = this.words1('author');
    const lines = this.lines();
    const how = this.pick(['addresses', 'replies', 'rewords', 'adds a line', 'sends back', 'notes', 'leaves out', 'renames']);
    const target = threads.length ? this.pick(threads) : null;
    if (how === 'addresses') threads = threads.map((/** @type {any} */ t) => (this.chance(60) ? { ...t, status: 'resolved' } : t));
    if (how === 'replies' && target) target.comments.push({ author: '@author', text });
    if (how === 'rewords') lines[this.r(lines.length)] = this.words1('line');
    if (how === 'adds a line') lines.splice(this.r(lines.length), 0, this.words1('line'));
    if (how === 'notes') threads.push({ id: `own-${this.n}`, status: this.pick(['open', 'resolved']), line: 1, comments: [{ author: '@author', text }] });
    if (how === 'leaves out') threads = threads.filter(() => this.chance(50));
    const unread = [...this.said].filter(([, c]) => c.by === 'you' && !c.heard).map(([words]) => words);
    const revision = this.item().revision;
    const block = this.block({ content: lines.join('\n'), threads, ...(how === 'renames' ? { title: text } : {}) });
    const r = this.tools('author').update_block({ block });
    this.tell(
      `@author ${how}${stale ? ', from a copy it read before' : ''}${how === 'replies' && target ? ` in ${target.id}` : ''}: ${r.message.slice(0, 110)}`,
    );
    // A refusal gives it the person's answer, whole.
    this.hears(r.message);
    if (!r.ok) return;
    if (unread.length && this.item().revision !== revision) this.breaks('nothing unread revised over', unread.join(', '));
    this.forgetsItsOwn(threads);
    if (how === 'replies' && target && this.threads().some((/** @type {any} */ t) => t.id === target.id))
      this.says('author', { threadId: target.id, text }, before);
    if (how === 'notes') this.says('author', { text }, before);
    this.newer(before, (id) => this.set.get(id)?.heard !== false);
  }

  async personActs() {
    const it = this.item();
    const before = new Map(this.threads().map((/** @type {any} */ t) => [t.id, t.status]));
    const any = this.threads().length ? this.pick(this.threads()) : null;
    const verdict = this.pick(['comment', 'approve', 'request_changes']);
    const text = this.words1('you');
    const how = this.pick(['sets', 'sets', 'comments', 'comments', 'replies', 'decides', 'writes', 'stops', 'sends now']);
    const submit = (/** @type {any[]} */ comments) => {
      this.rt.act(this.t.id, it.id, 'submit', { verdict, comments }, it.revision ?? 1);
      if (comments[0]) this.says('you', comments[0], before);
      this.newer(before);
    };
    const status = this.pick(['open', 'resolved']);
    const about = { sets: `${any?.id} ${status} (it was ${any?.status})`, replies: `in ${any?.id} (${any?.status}) ${text}`, comments: text, decides: verdict };
    this.tell(`The person ${how} ${/** @type {any} */ (about)[how] ?? ''}`);
    try {
      if (how === 'sets' && any) this.personSets(any.id, status);
      if (how === 'comments') submit([{ line: 1 + this.r(this.lines().length), text }]);
      if (how === 'replies' && any) submit([{ threadId: any.id, text }]);
      if (how === 'decides') submit([]);
      if (how === 'writes') this.rt.sendMessage(this.t.id, { text: `@${this.pick(HANDLES)} go on` });
      if (how === 'stops') this.personStops(this.pick(HANDLES));
      if (how === 'sends now') this.personSendsNow();
    } catch (e) {
      // A refusal the page would show. Anything else is a bug.
      if (!(/** @type {any} */ (e.status ?? /** @type {any} */ (e).statusCode))) throw e;
      this.tell(`  refused: ${/** @type {Error} */ (e).message.slice(0, 70)}`);
    }
  }
  personSets(/** @type {string} */ id, /** @type {string} */ status) {
    const r = this.rt.act(this.t.id, this.item().id, '@status', { threadId: id, status });
    if (!r.unchanged) this.set.set(id, { status, heard: false });
  }
  /** Whoever sent what it hadn't heard is told, so a reviewer's is no longer owed to it. @param {string} handle */
  personStops(handle) {
    const waiting = JSON.stringify(this.rt.delivery.waiting(this.ids[handle]).filter((/** @type {any} */ e) => e.source === 'review'));
    for (const [words, c] of this.said) if (handle === 'author' && waiting.includes(words)) c.told = true;
    this.rt.stop(this.ids[handle], { by: 'you' });
    if (handle === 'author') this.copy = null;
  }
  personSendsNow() {
    const waiting = HANDLES.flatMap((h) => this.rt.delivery.waiting(this.ids[h])).find((/** @type {any} */ e) => e.source === 'person');
    if (!waiting) return;
    sendEntryNow(this.rt, this.t.id, waiting.id);
    // It stops the agent's turn, so that turn does nothing more.
    if (waiting.sessionId === this.ids.author) this.copy = null;
  }

  // ── What the model knows ──
  /** Someone said something: in a thread, or starting one, on the words there. @param {string} by @param {any} c @param {Map<string, string>} before */
  says(by, c, before) {
    this.said.set(c.text, { by, heard: 0, told: false });
    const t = this.threads().find((/** @type {any} */ x) => x.comments.some((/** @type {any} */ y) => y.text === c.text));
    if (!t) return; // check() says so
    if (c.threadId === undefined && typeof t.line === 'number') this.words.set(t.id, this.lines()[t.line - 1]);
    const was = before.get(t.id);
    // The person's status the author hasn't heard stands even over its reply.
    const kept = by === 'author' && this.set.get(t.id)?.heard === false;
    const opened = t.status === 'open' || (by === 'author' && t.status === 'addressed');
    const own = by === 'author' && t.comments[0].author === '@author';
    if (c.threadId !== undefined && (was === 'resolved' || was === 'outdated') && !opened && !kept && !own)
      this.breaks('a reply reopens', `${by} in ${t.id}: ${was} → ${t.status}`);
  }
  /** Whoever just acted is newer than a status the person set, where they changed it. @param {Map<string, string>} before @param {(id: string) => boolean} [may] */
  newer(before, may = () => true) {
    for (const t of this.threads()) if (before.get(t.id) !== t.status && this.set.get(t.id)?.status !== t.status && may(t.id)) this.set.delete(t.id);
  }
  /** Its own threads, that no one else spoke in or set, are the author's to drop. @param {any[]} sent */
  forgetsItsOwn(sent) {
    const kept = new Set([...sent, ...this.threads()].flatMap((t) => t.comments.map((/** @type {any} */ c) => c.text)));
    for (const [words, c] of this.said) if (c.by === 'author' && !kept.has(words) && !this.inOthers(words)) this.said.delete(words);
    for (const [id, s] of this.set) if (s.heard && !this.threads().some((/** @type {any} */ t) => t.id === id)) this.set.delete(id);
  }
  /** Whether the author said it in a thread someone else spoke in, as it was read last. @param {string} words */
  inOthers(words) {
    return (this.last ?? []).some(
      (/** @type {any} */ t) =>
        t.comments.some((/** @type {any} */ c) => c.text === words) && t.comments.some((/** @type {any} */ c) => c.author !== '@author'),
    );
  }

  check() {
    const threads = this.threads();
    const times = new Map();
    for (const t of threads) for (const c of t.comments) times.set(c.text, (times.get(c.text) ?? 0) + 1);
    for (const words of this.said.keys()) if (times.get(words) !== 1) this.breaks('said once', `${words} is there ${times.get(words) ?? 0} times`);
    // One its author dropped is a new thread if it comes back, from a copy read before.
    for (const id of this.words.keys()) if (!threads.some((/** @type {any} */ t) => t.id === id)) this.words.delete(id);
    const lines = this.lines();
    for (const t of threads) {
      const on = this.words.get(t.id);
      if (on !== undefined && !t.outdated && lines[t.line - 1] !== on) this.breaks('on its text', `${t.id} is on “${lines[t.line - 1]}”, not “${on}”`);
      const s = this.set.get(t.id);
      if (s && !s.heard && t.status !== s.status && !t.outdated) this.breaks('their status stands', `${t.id}: set ${s.status}, now ${t.status}`);
    }
    for (const [id, s] of this.set) if (!s.heard && !threads.some((/** @type {any} */ t) => t.id === id)) this.breaks('their status stands', `${id} is gone`);
    this.last = structuredClone(threads);
  }

  // ── The play ──
  /** @param {number} steps */
  async play(steps) {
    for (let i = 0; i < steps && !this.broken.length; i++) {
      const at = this.r(100);
      if (at < 8 && !this.held) this.hold();
      else if (at < 12 && !this.held) {
        this.restarted = true;
        await this.restart();
      } else if (at < 50) await this.personActs();
      else if (at < 90) this.act(this.pick(HANDLES));
      else this.endTurns();
      if (this.held && --this.held.steps <= 0) await this.letGo();
      if (this.chance(60)) await sleep(1);
      this.check();
    }
    if (this.held) await this.letGo();
    if (!this.broken.length) await this.settles();
  }
  /** Everyone stops, then the person writes to the author once more. */
  async settles() {
    this.quiet = true;
    await this.calm();
    for (const [words, c] of this.said)
      if (c.by !== 'author' && !c.told && (c.heard < 1 || (c.heard > 1 && !this.restarted))) this.breaks('heard once', `${words} was heard ${c.heard} times`);
    this.rt.sendMessage(this.t.id, { text: '@author wrap up' });
    await this.calm();
    for (const [id, s] of this.set) if (!s.heard) this.breaks('their status heard', `${id} set ${s.status}`);
    const waiting = HANDLES.flatMap((h) => this.rt.delivery.waiting(this.ids[h]).map((/** @type {any} */ e) => `${h}: ${e.source}`));
    if (waiting.length || arrange.liveTurns(this.rt)) this.breaks('goes quiet', waiting.join(', ') || 'a turn is still live');
    this.check();
  }
}

/** @param {number} seed @param {number} [steps] @returns {Promise<{ broken: { name: string, what: string }[], story: string[] }>} */
export async function play(seed, steps = 40) {
  const room = new Play(seed);
  await room.open();
  try {
    await room.play(steps);
  } finally {
    await room.close();
  }
  return { broken: room.broken, story: room.story };
}

/** One failure as it's read: what broke, what that protects, and how it came to it. @param {number} seed @param {Awaited<ReturnType<typeof play>>} r */
export const told = (seed, { broken: [{ name, what }], story }) =>
  `seed ${seed} broke “${name}” (${/** @type {any} */ (INVARIANTS)[name]}): ${what}\n${story.slice(-Number(process.env.STORY ?? 18)).join('\n')}`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [from, to] = [Number(process.argv[2] ?? 1), Number(process.argv[3] ?? 200)];
  let failed = 0;
  for (let seed = from; seed <= to; seed++) {
    const r = await play(seed);
    if (r.broken.length) console.log(`${told(seed, r)}\n`, ++failed);
  }
  console.log(`${to - from + 1} seeds, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
