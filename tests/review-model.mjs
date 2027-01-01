// A random room around one review (#2215, #2216): its author, two reviewers and the person act in any order, on copies
// they read before, in the middle of each other's turns, over held commits, restarts and Stops, and a model of what each
// said and set checks what must always hold. play(seed) plays one room, the same each time, and returns the invariants it
// broke, by name, with the story so far. tests/review-model.test.mjs plays fixed seeds; to look further:
// node tests/review-model.mjs 1 2000
import { pathToFileURL } from 'node:url';
import { formatMessage } from '../server/adapters/guide.mjs';
import { sendEntryNow } from '../server/entry-queue.mjs';
import * as arrange from './arrange.mjs';
import { authorUpdates } from './review-model-author.mjs';
import { told } from './review-model-invariants.mjs';
import { HANDLES, ModelRoom } from './review-model-room.mjs';

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

class Play extends ModelRoom {
  /** @param {number} seed */
  constructor(seed) {
    super(seed);
    /** @type {{ name: string, what: string }[]} */
    this.broken = [];
    /** @type {Map<string, { by: string, heard: number, told: boolean, landing: boolean }>} every comment, by its own text; told: its author was told it went unheard; landing: its sender isn't answered yet */
    this.said = new Map();
    /** @type {Map<string, string>} the words each thread is on */
    this.words = new Map();
    /** @type {Map<string, { status: string, heard: boolean }>} the statuses the person set that still are the thread's */
    this.set = new Map();
    /** @type {Set<string>} addressed threads whose starter has spoken in them since it was asked */
    this.spokeIn = new Set();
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
    if (m.event?.action === 'rereview' && !this.raced.has(s.handle)) this.checkRereview(m.event);
    if (!this.quiet && this.chance(50)) await new Promise((r) => this.turns.push(() => r(undefined)));
    if (ctx.signal.aborted) {
      if (s.handle === 'author') this.copy = null;
      return;
    }
    for (let k = 0; k < 2 && !this.quiet; k++) if (this.chance(50)) await this.act(s.handle);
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
  /** An agent’s, or with none, the person’s: one at a time, so what each did is read before the next. @param {string} [handle] */
  act(handle) {
    const done = this.acts.then(async () => {
      // A change of the review waits for the person’s answer held behind the commit, and so for the commit (#2602): the
      // disk takes it first, or the play, which waits for each act, would never let it go. The person’s next answer may be
      // decided on the held one meanwhile: its reply joins those behind the commit, and the play goes on.
      const behind = !handle && Boolean(this.held) && this.answering.length > 0 && this.pick([true, false]);
      if (this.held && this.answering.length && !behind) await this.letGo();
      this.acting = true;
      if (!handle) return this.personActs(behind);
      if (this.item().closed) return;
      if (handle !== 'author') await this.reviewerReviews(handle);
      else if (this.copy) await authorUpdates(this);
      this.check();
    });
    this.acts = done.catch(() => {}).then(() => (this.acting = false));
    return done;
  }

  /** @param {string} handle */
  async reviewerReviews(handle) {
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
    if (args.comments) this.saying(handle, text);
    const r = await this.tools(handle).review_block({ blockId: 'plan', revision: this.item().revision, ...args });
    this.tell(`@${handle} reviews ${JSON.stringify(args)}${r.ok ? '' : `: refused, ${r.message.slice(0, 70)}`}`);
    if (!r.ok) return void this.said.delete(text);
    if (args.comments) this.says(handle, args.comments[0], before);
    const replied = args.comments?.[0].threadId;
    if (before.get(replied) === 'addressed' && mine.some((/** @type {any} */ t) => t.id === replied)) this.spokeIn.add(replied);
    this.newer(before);
  }

  /** @param {boolean} [behind]  an answer decided on one held behind the commit, whose reply isn’t awaited */
  async personActs(behind = false) {
    const it = this.item();
    const before = new Map(this.threads().map((/** @type {any} */ t) => [t.id, t.status]));
    const any = this.threads().length ? this.pick(this.threads()) : null;
    const verdict = this.pick(['comment', 'approve', 'request_changes']);
    const text = this.words1('you');
    const how = behind
      ? this.pick(['comments', 'replies', 'decides'])
      : this.pick(['sets', 'sets', 'comments', 'comments', 'replies', 'corrects', 'decides', 'writes', 'stops', 'sends now']);
    const submit = async (/** @type {any[]} */ comments) => {
      if (comments[0]) this.saying('you', text);
      const sent = this.rt.act(this.t.id, it.id, 'submit', { verdict, comments }, it.revision ?? 1).then(() => {
        if (comments[0]) this.says('you', comments[0], before);
        this.newer(before);
      });
      // Behind a held commit, its reply waits for the commit’s line and then its own (#2602): the room goes on, as the page does.
      if (this.held) this.answering.push(sent.catch((e) => this.refused(e, text)));
      else await sent;
    };
    const status = this.pick(['open', 'resolved']);
    const about = { sets: `${any?.id} ${status} (it was ${any?.status})`, replies: `in ${any?.id} (${any?.status}) ${text}`, comments: text, decides: verdict };
    this.tell(`The person ${how} ${/** @type {any} */ (about)[how] ?? ''}${behind ? ', behind their answer held for the commit' : ''}`);
    try {
      if (how === 'sets' && any) await this.personSets(any.id, status);
      if (how === 'comments') await submit([{ line: 1 + this.r(this.lines().length), text }]);
      if (how === 'replies' && any) await submit([{ threadId: any.id, text }]);
      if (how === 'corrects') await this.personCorrects(text, before);
      if (how === 'decides') await submit([]);
      if (how === 'writes') this.rt.sendMessage(this.t.id, { text: `@${this.pick(HANDLES)} go on` });
      if (how === 'stops') this.personStops(this.pick(HANDLES));
      if (how === 'sends now') this.personSendsNow();
    } catch (e) {
      this.refused(e, text);
    }
  }
  /** A refusal the page would show. Anything else is a bug. @param {any} e @param {string} text  what was said */
  refused(e, text) {
    if (!(e.status ?? e.statusCode)) throw e;
    this.said.delete(text);
    this.tell(`  refused: ${/** @type {Error} */ (e).message.slice(0, 70)}`);
  }
  /** The last comment of theirs in a thread, said again in other words, after it. @param {string} text @param {Map<string, string>} before */
  async personCorrects(text, before) {
    const t = this.threads().find((/** @type {any} */ x) => x.comments.some((/** @type {any} */ c) => c.author === 'you'));
    if (!t) return;
    this.saying('you', text);
    await this.rt.act(this.t.id, this.item().id, '@correct', { threadId: t.id, text });
    // Its event gives the words apart from a review’s comments, so it isn’t counted as heard.
    this.says('you', { text }, before);
    Object.assign(this.said.get(text) ?? {}, { heard: 1, told: true });
  }
  async personSets(/** @type {string} */ id, /** @type {string} */ status) {
    const r = await this.rt.act(this.t.id, this.item().id, '@status', { threadId: id, status });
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
  /** Someone is about to say something: a turn it starts may hear it before its sender is answered. @param {string} by @param {string} text */
  saying(by, text) {
    if (!this.said.has(text)) this.said.set(text, { by, heard: 0, told: false, landing: true });
  }
  /** Someone said something: in a thread, or starting one, on the words there. @param {string} by @param {any} c @param {Map<string, string>} before */
  says(by, c, before) {
    this.saying(by, c.text);
    /** @type {any} */ (this.said.get(c.text)).landing = false;
    const t = this.threads().find((/** @type {any} */ x) => x.comments.some((/** @type {any} */ y) => y.text === c.text));
    if (!t) return; // check() says so
    if (c.threadId === undefined && typeof t.line === 'number') this.words.set(t.id, this.lines()[t.line - 1]);
    const was = before.get(t.id);
    // The person's status the author hasn't heard stands even over its reply.
    const kept = by === 'author' && this.set.get(t.id)?.heard === false;
    const opened = t.status === 'open' || (by === 'author' && t.status === 'addressed');
    const own = by === 'author' && t.comments[0].author === '@author';
    // Its text gone, one the author answers as resolved is done, with the answer in it (the owner, 13 December 2026).
    const done = by === 'author' && c.status === 'resolved' && Boolean(t.outdated);
    if (c.threadId !== undefined && (was === 'resolved' || was === 'outdated') && !opened && !kept && !own && !done)
      this.breaks('a reply reopens', `${by} in ${t.id}: ${was} → ${t.status}`);
  }
  /** Whoever just acted is newer than a status the person set, where they changed it. @param {Map<string, string>} before @param {(id: string) => boolean} [may] */
  newer(before, may = () => true) {
    for (const t of this.threads()) if (before.get(t.id) !== t.status && this.set.get(t.id)?.status !== t.status && may(t.id)) this.set.delete(t.id);
  }

  check() {
    const threads = this.threads();
    const times = new Map();
    for (const t of threads) for (const c of t.comments) times.set(c.text, (times.get(c.text) ?? 0) + 1);
    for (const [words, { landing }] of this.said)
      if ((times.get(words) ?? 0) > 1 || (!landing && !times.has(words))) this.breaks('said once', `${words} is there ${times.get(words) ?? 0} times`);
    for (const [words] of times) if (!this.said.has(words)) this.breaks('nobody’s words change', words);
    for (const id of this.words.keys()) if (!threads.some((/** @type {any} */ t) => t.id === id)) this.breaks('no thread goes', id);
    const lines = this.lines();
    for (const t of threads) {
      const on = this.words.get(t.id);
      if (on !== undefined && !t.outdated && lines[t.line - 1] !== on) this.breaks('on its text', `${t.id} is on “${lines[t.line - 1]}”, not “${on}”`);
      const s = this.set.get(t.id);
      if (s && !s.heard && t.status !== s.status && !t.outdated) this.breaks('their status stands', `${t.id}: set ${s.status}, now ${t.status}`);
    }
    for (const [id, s] of this.set) if (!s.heard && !threads.some((/** @type {any} */ t) => t.id === id)) this.breaks('their status stands', `${id} is gone`);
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
      } else if (at < 50) await this.act();
      else if (at < 90) await this.act(this.pick(HANDLES));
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
