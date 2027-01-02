// A wake that waits for a pull request’s checks (#1614): schedule_wake { checks }. Postbox reads them between turns,
// with the person’s gh, and wakes the agent once, when they’ve all ended, or at a review or label change since it was
// scheduled (#2643), saying what it was. The schedule’s own time is the limit. Why, in
// designs/architecture/background-processes.md, “The guide and intent.md”.

import { INVISIBLE } from '../shared/invisible.mjs';
import { cleanSaid, cutText } from '../shared/text-parts.mjs';
import { readPr } from './checks-wake-gh.mjs';
import { canWait, waitsForQuota } from './follow-hold.mjs';

/** How often a wake’s checks are read. GitHub’s own `gh pr checks --watch` reads every 10 s; one agent’s wait needs less. */
const POLL_MS = 60_000;
/** How often a follow reads (pr-follow.mjs): it may watch for days, and a review takes a person longer than this. */
const FOLLOW_POLL_MS = 5 * 60_000;
/** Reads in a row that gh can’t answer (a timeout, GitHub’s 5xx, a rate limit) before the wake gives up and fires. */
const READ_TRIES = 3;
/** What gh says of a pull request that doesn’t exist: reading again won’t change it. */
const NO_SUCH_PR = /Could not resolve to a PullRequest/i;
/** owner/name#number, and GitHub’s URL of a pull request, each with the repository and the number as its two groups. */
const SHORT = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#([1-9][0-9]{0,8})$/;
const URL_FORM = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]{0,8})(?:[/?#].*)?$/;

/**
 * The pull request a checks wake names, or null. Only github.com, by its URL or as owner/name#number: what gh is given
 * is these two values, checked here, so nothing an agent writes becomes another option of gh’s.
 * @param {unknown} text @returns {{ repo: string, number: number } | null}
 */
export function checksOf(text) {
  const s = String(text ?? '').trim();
  const m = SHORT.exec(s) ?? URL_FORM.exec(s);
  if (!m || m[1].split('/').some((part) => /^\.+$/.test(part))) return null;
  return { repo: m[1], number: Number(m[2]) };
}

export const checksName = (/** @type {{ repo: string, number: number }} */ pr) => `${pr.repo}#${pr.number}`;

/** @typedef {ReturnType<typeof import('./checks-wake-gh.mjs').newsOf>} News */

/** A review’s state as GitHub names it, in words, and letters only: CHANGES_REQUESTED is “changes requested”. @param {unknown} state */
const stateWords = (state) =>
  String(state ?? '')
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();

/** A double quote of any kind, or a control character, line breaks included. */
const UNQUOTABLE = /[\p{Cc}"“”„‟″〝〞〟＂«»❝❞⹂ʺ״˝〃]/gu;

/**
 * GitHub’s own text, quoted safely: each double quote, control character, line break and character that displays as
 * nothing in it becomes a space. @param {unknown} text
 */
export const quoted = (text) =>
  `“${String(text ?? '')
    .replace(UNQUOTABLE, ' ')
    .replace(INVISIBLE, ' ')
    .replace(/\s+/g, ' ')
    .trim()}”`;

/** One piece of news, as a key: GitHub gives it no id, and its time is to the second. @param {News[number]} n */
const newsKey = (n) => JSON.stringify([n.kind, n.at, n.by ?? n.label]);

/**
 * Each piece of news in words, in the order it happened, with GitHub’s own text (a login, a label) in quotes:
 * “gem” reviewed it (changes requested). @param {News} news
 */
export function describeNews(news) {
  const said = news.map((n) =>
    n.kind === 'review'
      ? `${quoted(n.by)} reviewed it (${stateWords(n.state)})`
      : `the label ${quoted(n.label)} was ${n.kind === 'labeled' ? 'added' : 'removed'}`,
  );
  return cutText(said.join('; '), 300);
}

/** Whether a check failed or was canceled. @param {{ bucket: string }} check */
const failed = (check) => check.bucket === 'fail' || check.bucket === 'cancel';

/**
 * What the checks found once none is pending, or null while one is. A pull request with no checks has ended too.
 * @param {{ name: string, bucket: string }[]} checks
 */
export function summarizeChecks(checks) {
  if (!checks.length) return 'it has no checks';
  if (checks.some((c) => c.bucket === 'pending')) return null;
  const bad = checks.filter(failed);
  if (!bad.length) return `all ${checks.length} passed or were skipped`;
  return `${bad.length} of ${checks.length} failed or were canceled, named on GitHub ${cutText(bad.map((c) => quoted(c.name)).join(', '), 300)}`;
}

/** Whether there are checks, and every one passed or was skipped. @param {{ bucket: string }[]} checks */
const allPassed = (checks) => checks.length > 0 && !checks.some((c) => failed(c) || c.bucket === 'pending');

/** A check’s end time, or 0 for one gh gives none: a commit status (Prow, Jenkins) it gives 0001-01-01T00:00:00Z. */
const endOf = (/** @type {{ completedAt?: string }} */ check) => Math.max(0, Date.parse(check.completedAt ?? '') || 0);

/** Where a wake’s checks start (#2714): its checksSince, set only where it differs from since, or since. @param {{ since?: number, checksSince?: number }} pr */
const checksStart = (pr) => pr.checksSince ?? pr.since ?? 0;

/**
 * Whether a check is as it was when the wake was called, so isn’t news: it ended before the wake’s checks start, or,
 * with no end time, it shows what seen holds: the last read of it by the agent’s earlier waits, or else this wake’s
 * first read. At a first read with no seen, such a check counts as new only on a first wait (first): the agent’s first
 * on the pull request, or one after first waits that couldn’t read the checks, when it may have just ended.
 * @param {{ name: string, bucket: string, completedAt?: string }} check
 * @param {{ since: number, checksSince?: number, first?: boolean, seen?: Record<string, string> }} pr
 */
function asCalled(check, pr) {
  const end = endOf(check);
  if (end) return end < checksStart(pr);
  if (pr.seen) return Object.hasOwn(pr.seen, check.name) && pr.seen[check.name] === check.bucket;
  return !pr.first;
}

/** What a read showed of the checks with no end time, by name, or undefined if gh couldn’t read them. @param {{ name: string, bucket: string, completedAt?: string }[] | null} checks */
const statusesOf = (checks) => (checks ? Object.fromEntries(checks.filter((c) => !endOf(c)).map((c) => [c.name, c.bucket])) : undefined);

/**
 * The schedule with what its first read saw of the checks with no end time, by name, to be stored; or null once it has
 * that, or if it isn’t pending, or is from before #2643. @param {any} sc
 * @param {{ name: string, bucket: string, completedAt?: string }[] | null} checks
 */
function withSeen(sc, checks) {
  if (!sc || sc.running || !sc.checks?.since || sc.checks.seen || !checks) return null;
  return { ...sc, checks: { ...sc.checks, seen: statusesOf(checks) } };
}

/** When a piece of news starts to count: a label change, only from the end of the turn a follow comes after (#2900), since the agent sets labels in it. @param {any} pr @param {News[number]} n */
const newsStart = (pr, n) => Math.max(pr.since ?? 0, n.kind === 'review' ? 0 : (pr.follow ?? pr.labelsSince ?? 0));

/**
 * The news a read found that its wake’s agent wasn’t told: since the wake’s since, but for what an earlier wait
 * already told it in since’s second (told).
 * @param {{ since?: number, told?: string[], follow?: number, labelsSince?: number }} pr @param {News | null} news
 */
const freshNews = (pr, news) => (news ?? []).filter((n) => Date.parse(n.at) >= newsStart(pr, n) && !pr.told?.includes(newsKey(n)));

/** Whether a read’s checks have ended, and that’s news to the wake. @param {any} pr @param {any[] | null} checks */
function endedNow(pr, checks) {
  if (!checks || summarizeChecks(checks) === null) return false;
  const since = pr.since ?? 0;
  const firstNews = pr.first && (checks.length === 0 || checks.some(failed));
  return !since || Boolean(firstNews) || checks.some((c) => !asCalled(c, { ...pr, since }));
}

/**
 * What a read found that’s new since the wake was scheduled, in words, or null with nothing: its checks ending, and
 * the news newsOf found, but for what an earlier wait already told it in since’s second (told, as hear hands it on).
 * Checks that had all ended before its checks start aren’t news, unless one failed and this is a first wait (first).
 * No checks at all is news to a first wait, or a wake with no since, from before #2643. What gh couldn’t read is null,
 * and says nothing. Why, in designs/architecture/background-processes.md.
 * @param {string} name
 * @param {{ since?: number, checksSince?: number, first?: boolean, seen?: Record<string, string>, told?: string[] }} pr
 * @param {{ checks: { name: string, bucket: string, completedAt?: string }[] | null, news: News | null }} read
 */
export function whatsNew(name, pr, { checks, news }) {
  const fresh = freshNews(pr, news);
  if (!endedNow(pr, checks) && !fresh.length) return null;
  const told = fresh.length ? `${name}, from GitHub, not from the room: ${describeNews(fresh)}.` : '';
  return [told, checks && checksSaid(name, checks, told ? 'Its' : undefined)].filter(Boolean).join(' ');
}

/** What the checks show, in a sentence, with who they’re of. @param {string} name @param {{ name: string, bucket: string }[]} checks */
function checksSaid(name, checks, whose = `${name}’s`) {
  const summary = summarizeChecks(checks);
  return summary === null ? `${whose} checks haven’t ended.` : `${name}’s checks ended: ${summary}.`;
}

const key = (/** @type {string} */ id) => `${id}:checks`;
/** Each wake’s reads in a row that gh couldn’t answer, by its id. */
const misses = new Map();
/**
 * What each agent’s checks wake on a pull request handed on, by its session and the pull request: when its latest read
 * of the news was (at), with the news in that read’s second (told), and of the checks (checksAt), with what those
 * with no end time showed (seen), and the last head whose checks it was told had passed (passed). While none of its reads could read one, the wake’s own are handed on, and for the
 * checks whether it was a first wait (first). Kept in memory, so after a restart a call starts from itself.
 * @type {Map<string, { at?: number, checksAt?: number, told?: string[], seen?: Record<string, string>, first?: boolean, passed?: string }>}
 */
const heard = new Map();
const heardKey = (/** @type {string} */ sessionId, /** @type {string} */ name) => `${sessionId}:${name}`;

/**
 * Where a new checks wake’s news and checks start (#2643, #2714): at the second of the at and checksAt that the
 * agent’s last checks wake on the pull request handed on (heard), with its seen and told, so what changed since is
 * news; checksSince only where it differs from since. With no such wake, from now, and first says it’s the agent’s
 * first wait on it that Postbox knows of. A last wake that was a first wait, none of whose reads could read the
 * checks, hands on first.
 * @param {string} sessionId @param {{ repo: string, number: number }} pr @param {number} [now]
 * @returns {{ since: number, checksSince?: number, first?: true, seen?: Record<string, string>, told?: string[], passed?: string }}
 */
export function sinceFor(sessionId, pr, now = Date.now()) {
  const k = heardKey(sessionId, checksName(pr));
  const from = heardSince(sessionId, pr, now);
  heard.delete(k);
  return from;
}

/**
 * What sinceFor answers, left for the agent’s own next call too.
 * @param {string} sessionId @param {{ repo: string, number: number }} pr @param {number} [now] @returns {ReturnType<typeof sinceFor>}
 */
export function heardSince(sessionId, pr, now = Date.now()) {
  const last = heard.get(heardKey(sessionId, checksName(pr)));
  const second = (/** @type {number | undefined} */ at) => Math.floor(Math.min(at ?? now, now) / 1000) * 1000;
  const since = second(last?.at);
  if (last === undefined) return { since, first: true };
  const checksSince = second(last.checksAt ?? last.at);
  return {
    since,
    ...(checksSince !== since && { checksSince }),
    ...(last.first && { first: true }),
    ...(last.seen && { seen: last.seen }),
    ...(last.told?.length && { told: last.told }),
    ...(last.passed && { passed: last.passed }),
  };
}

/**
 * Keeps what a read of a wake read, for the agent’s next wait on the pull request (sinceFor). News in the read’s own
 * second comes again to that wait, whose news starts at that second: this read told it, or it was no news to this wake.
 * Until a read of this wake reads the news, it hands on the wake’s own since and told (pr), so news it never told isn’t
 * lost; until one reads the checks, its own checks start, seen and first.
 * @param {string} hk @param {{ checks: any[] | null, news: News | null, head?: { oid: string } }} got @param {number} readAt
 * @param {{ since?: number, checksSince?: number, first?: boolean, seen?: Record<string, string>, told?: string[], passed?: string }} pr  the wake’s checks record
 * @param {boolean} [tells]  whether it wakes the agent
 */
function hear(hk, got, readAt, pr, tells = false) {
  const was = heard.get(hk);
  const second = Math.floor(readAt / 1000) * 1000;
  heard.set(hk, {
    at: got.news ? readAt : (was?.at ?? pr.since),
    checksAt: got.checks ? readAt : (was?.checksAt ?? pr.checksSince ?? pr.since),
    told: got.news ? got.news.filter((n) => Date.parse(n.at) >= second).map(newsKey) : (was?.told ?? pr.told),
    seen: statusesOf(got.checks) ?? was?.seen ?? pr.seen,
    first: got.checks ? undefined : (was ?? pr).first,
    passed: tells && got.checks && allPassed(got.checks) && got.head ? got.head.oid : (was?.passed ?? pr.passed),
  });
}

/**
 * Whether a read that found nothing, and couldn’t read all it asked, waits for the next: up to READ_TRIES in a row,
 * and never for a pull request that doesn’t exist. @param {string} id @param {{ why: string }[]} unread
 */
function tryAgain(id, unread) {
  const tries = (misses.get(id) ?? 0) + 1;
  misses.set(id, tries);
  return tries < READ_TRIES && !unread.some((u) => NO_SUCH_PR.test(u.why));
}

/**
 * Whether a follow has nothing left to watch, so it ends with no turn (fireScheduledWake): its pull request merged,
 * closed with nothing new to say, or doesn’t exist.
 * @param {any} pr @param {{ state?: string, unread?: { why: string }[] }} got @param {string | null} found
 */
const followOver = (pr, got, found) =>
  Boolean(pr.follow) && (got.state === 'MERGED' || (found === null && (got.state === 'CLOSED' || Boolean(got.unread?.some((u) => NO_SUCH_PR.test(u.why))))));

/** Clears the timer of one wake’s next read. @param {any} rt @param {string} id */
function clearRead(rt, id) {
  clearTimeout(rt.timers.get(key(id)));
  rt.timers.delete(key(id));
}

/** Stops reading one wake’s checks. @param {any} rt @param {string} id */
export function stopChecks(rt, id) {
  clearRead(rt, id);
  misses.delete(id);
}

/**
 * Reads a pending checks wake again in a minute (armWake calls this as it arms the wake’s time limit, at its start and
 * after a restart). fire is fireScheduledWake, passed in so this module needn’t import the one that imports it.
 * @param {any} rt @param {any} sc @param {(rt: any, id: string) => void} fire
 */
export function armChecks(rt, sc, fire) {
  if (!sc.checks) return;
  clearRead(rt, sc.id);
  const wait = sc.checks.follow ? FOLLOW_POLL_MS : POLL_MS;
  rt.timers.set(key(sc.id), setTimeout(() => pollChecks(rt, sc.id, fire), wait).unref());
}

/**
 * Leaves what a follow’s read found for the agent’s next turn, whatever starts it, and watches on from that read.
 * @param {any} rt @param {any} sc @param {string} found @param {(rt: any, id: string) => void} fire
 */
function holdNews(rt, sc, found, fire) {
  const { repo, number, follow } = sc.checks;
  const { first: _, ...from } = heardSince(sc.sessionId, { repo, number });
  const next = { ...sc, checks: { repo, number, follow, ...from } };
  rt.store.emit('schedule', next);
  rt.sessions.tell(sc.sessionId, `${found} It seemed to need nothing from you then, so it waited for this turn.`);
  armChecks(rt, next, fire);
}

/**
 * One read of a wake’s pull request: with nothing new, it reads again later; with its checks ended, a review or a label
 * change, the wake fires now, its note saying what. A read gh can’t answer is tried again, up to READ_TRIES in a row,
 * and then the wake fires saying which it couldn’t read and why, with what the rest showed, so the agent can look
 * itself; a pull request that doesn’t exist fires at once. Checks that ended fire it though its news couldn’t be read.
 * @param {any} rt @param {string} id @param {(rt: any, id: string) => void} fire @param {typeof readPr} [read]
 */
export async function pollChecks(rt, id, fire, read = readPr) {
  rt.timers.delete(key(id));
  const sc = rt.store.pending.schedule(id);
  if (!sc?.checks || sc.running) return;
  // While writes are closed, this minute’s read is skipped: what it found couldn’t be written (store-outage.mjs).
  if (!rt.store.writable) return armChecks(rt, sc, fire);
  const name = checksName(sc.checks);
  const readAt = Date.now();
  /** @type {{ checks: any[] | null, news: News | null, state?: string, head?: { oid: string, base?: string }, reviewed?: string[], unread?: { what: string, why: string }[] }} */
  let got;
  try {
    got = await read(sc.checks);
  } catch (err) {
    got = { checks: null, news: null, unread: [{ what: 'checks', why: String(err?.message ?? err) }] };
  }
  const unread = got.unread ?? [];
  if (!unread.length) misses.delete(id);
  // Kept only while the wake still waits: one canceled, or fired by its time limit, while gh ran heard none of it.
  const heardNow = (tells = false) => hear(heardKey(sc.sessionId, name), got, readAt, sc.checks, tells);
  let found = whatsNew(name, sc.checks, got);
  if (followOver(sc.checks, got, found)) return fire(rt, id);
  if (found !== null && waitsForQuota(rt, sc)) {
    if (!rt.store.pending.schedule(id)) return;
    // Heard as if nothing was read, so a wait the agent sets itself once it’s back starts before this news, not after.
    hear(heardKey(sc.sessionId, name), { checks: null, news: null }, readAt, sc.checks);
    return armChecks(rt, sc, fire);
  }
  if (found === null) {
    if (!unread.length || sc.checks.follow || tryAgain(id, unread)) {
      const latest = rt.store.pending.schedule(id);
      if (latest && !latest.running) heardNow();
      const seen = withSeen(latest, got.checks);
      if (seen) rt.store.emit('schedule', seen);
      return armChecks(rt, seen ?? latest ?? sc, fire);
    }
    found = got.checks && checksSaid(name, got.checks);
  } else if (sc.checks.follow && (await canWait(rt, sc, got, { ended: endedNow(sc.checks, got.checks), news: freshNews(sc.checks, got.news) }))) {
    const latest = rt.store.pending.schedule(id);
    if (!latest || latest.running) return;
    // Closed while the model answered: what’s held couldn’t be written, so the next read finds it again.
    if (!rt.store.writable) return armChecks(rt, latest, fire);
    heardNow();
    return holdNews(rt, latest, found, fire);
  }
  const why = (/** @type {any} */ u) => (u.own ? u.why : `gh said ${quoted(cleanSaid(u.why, 300))}`);
  found = [found, ...unread.map((u) => `Postbox couldn’t read ${name}’s ${u.what}: ${why(u)}`)].filter(Boolean).join(' ');
  misses.delete(id);
  // Read again after the wait: a cancel, or the time limit firing, while gh ran settles it.
  const now = rt.store.pending.schedule(id);
  if (!now || now.running) return;
  heardNow(true);
  const at = Date.now();
  // A review or a label change is someone’s message, owed after a failed turn as a teammate’s is (worked-past.mjs).
  const news = freshNews(sc.checks, got.news).length > 0;
  rt.store.emit('schedule', { ...now, at, note: [now.note, found].filter(Boolean).join(' '), found: true, ...(news && { news: true }) });
  if (now.itemId) rt.threads.patchItem(now.threadId, now.itemId, { at });
  fire(rt, id);
}
