// A wake that waits for a pull request’s checks (#1614): schedule_wake { checks }. Postbox reads them between turns,
// with the person’s gh, and wakes the agent once, when they’ve all ended, or at a review or label change since it was
// scheduled (#2643), saying what it was. The schedule’s own time is the limit. Why, in
// designs/architecture/background-processes.md, “The guide and intent.md”.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { cutText } from '../shared/text-parts.mjs';

/** How often a wake’s checks are read. GitHub’s own `gh pr checks --watch` reads every 10 s; one agent’s wait needs less. */
const POLL_MS = 60_000;
const GH_TIMEOUT_MS = 30_000;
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

/** gh’s arguments, as an array: a read of the checks and nothing else. @param {{ repo: string, number: number }} pr */
export const ghChecksArgs = (pr) => ['pr', 'checks', String(pr.number), '--repo', pr.repo, '--json', 'name,bucket,completedAt'];

/** GitHub’s query for a pull request’s reviews and labels added or removed since a time, each with when it happened. */
const NEWS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $since: DateTime!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    timelineItems(since: $since, first: 50, itemTypes: [PULL_REQUEST_REVIEW, LABELED_EVENT, UNLABELED_EVENT]) { nodes {
      __typename
      ... on PullRequestReview { state submittedAt author { login } }
      ... on LabeledEvent { createdAt label { name } }
      ... on UnlabeledEvent { createdAt label { name } }
    } }
  } }
}`;

/**
 * gh’s arguments for that query, as an array: the repository, number and time go in as GraphQL variables, never into it.
 * @param {{ repo: string, number: number, since: number }} pr
 */
export function ghNewsArgs(pr) {
  const [owner, name] = pr.repo.split('/');
  const vars = [`owner=${owner}`, `name=${name}`, `since=${new Date(pr.since).toISOString()}`].flatMap((v) => ['-f', v]);
  return ['api', 'graphql', '-f', `query=${NEWS_QUERY}`, ...vars, '-F', `number=${pr.number}`];
}

/**
 * What GitHub’s answer to that query holds, oldest first. A review still pending, so not yet submitted, isn’t news.
 * @param {any} answer @returns {{ kind: 'review' | 'labeled' | 'unlabeled', at: string, by?: string, state?: string, label?: string }[]}
 */
export function newsOf(answer) {
  const nodes = answer?.data?.repository?.pullRequest?.timelineItems?.nodes ?? [];
  return nodes.flatMap((n) => {
    if (n?.__typename === 'PullRequestReview')
      return n.submittedAt ? [{ kind: 'review', at: n.submittedAt, by: n.author?.login ?? 'someone', state: n.state }] : [];
    if (n?.__typename === 'LabeledEvent') return [{ kind: 'labeled', at: n.createdAt, label: n.label?.name ?? '' }];
    if (n?.__typename === 'UnlabeledEvent') return [{ kind: 'unlabeled', at: n.createdAt, label: n.label?.name ?? '' }];
    return [];
  });
}

/** A review’s state as GitHub names it, in words: CHANGES_REQUESTED is “changes requested”. @param {unknown} state */
const stateWords = (state) =>
  String(state ?? '')
    .toLowerCase()
    .replaceAll('_', ' ');

/** Each piece of news in words, in the order it happened: “gem reviewed it (changes requested)”. @param {ReturnType<typeof newsOf>} news */
export function describeNews(news) {
  const said = news.map((n) =>
    n.kind === 'review' ? `${n.by} reviewed it (${stateWords(n.state)})` : `“${n.label}” was ${n.kind === 'labeled' ? 'added' : 'removed'}`,
  );
  return cutText(said.join('; '), 300);
}

/**
 * What the checks found once none is pending, or null while one is. A pull request with no checks has ended too.
 * @param {{ name: string, bucket: string }[]} checks
 */
export function summarizeChecks(checks) {
  if (!checks.length) return 'it has no checks';
  if (checks.some((c) => c.bucket === 'pending')) return null;
  const bad = checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel');
  if (!bad.length) return `all ${checks.length} passed or were skipped`;
  return `${bad.length} of ${checks.length} failed or were canceled: ${cutText(bad.map((c) => c.name).join(', '), 300)}`;
}

/**
 * Whether a check had ended before the wake was scheduled, so isn’t news. gh gives a commit status (Prow, Jenkins) no
 * end time, as 0001-01-01T00:00:00Z, and such a check, or one with none at all, counts as new: a wake scheduled while
 * it ran must fire when it ends, as it did before #2643.
 * @param {{ completedAt?: string }} check @param {number} since
 */
function endedBefore(check, since) {
  const t = Date.parse(check.completedAt ?? '');
  return t > 0 && t < since;
}

/**
 * What a read found that’s new since the wake was scheduled, in words, or null with nothing: its checks ending (checks
 * that had all ended before it are the state it was asked from, not news), and the news newsOf found. No checks at all
 * is news only to a wake from before #2643, with no since: else a wait for a review on a repository with no CI would
 * fire at its first read; a run that starts later and ends still fires.
 * @param {string} name @param {{ since?: number }} pr
 * @param {{ checks: { name: string, bucket: string, completedAt?: string }[], news: ReturnType<typeof newsOf> }} read
 */
export function whatsNew(name, pr, { checks, news }) {
  const since = pr.since ?? 0;
  const fresh = news.filter((n) => Date.parse(n.at) >= since);
  const summary = summarizeChecks(checks);
  const ended = summary !== null && (!since || checks.some((c) => !endedBefore(c, since)));
  if (!ended && !fresh.length) return null;
  const said = fresh.length ? [`${name}: ${describeNews(fresh)}.`] : [];
  said.push(summary === null ? 'Its checks haven’t ended.' : `${name}’s checks ended: ${summary}.`);
  return said.join(' ');
}

/** Runs the person’s gh, from a folder that’s no repository, so only the arguments say which. @param {string[]} args */
function runGh(args) {
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: homedir(),
    // gh reads its sign-in from the person’s own config folder; Postbox passes the folder, never a token.
    GH_CONFIG_DIR: process.env.GH_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'gh'),
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    NO_COLOR: '1',
  };
  return /** @type {Promise<{ err: Error | null, stdout: string, stderr: string }>} */ (
    new Promise((resolve) => {
      execFile('gh', args, { env, cwd: tmpdir(), timeout: GH_TIMEOUT_MS }, (err, stdout, stderr) => resolve({ err, stdout, stderr }));
    })
  );
}

const failed = (/** @type {{ err: Error | null, stderr: string }} */ r) => new Error(String(r.stderr || r.err?.message || 'gh gave no answer').trim());

/**
 * Reads the checks. gh exits 8 while checks are pending and 1 when one failed, with the JSON still written, so its
 * output is read whatever the exit code.
 * @param {{ repo: string, number: number }} pr @returns {Promise<{ name: string, bucket: string, completedAt?: string }[]>}
 */
export async function readChecks(pr) {
  const r = await runGh(ghChecksArgs(pr));
  try {
    return JSON.parse(r.stdout);
  } catch {
    // gh says “no checks reported” on stderr, with exit code 1 and no JSON, for a pull request with none.
    if (/no checks reported/i.test(r.stderr)) return [];
    throw failed(r);
  }
}

/** Reads the news since the wake was scheduled. GitHub answers a pull request that doesn’t exist with errors. @param {{ repo: string, number: number, since: number }} pr */
export async function readNews(pr) {
  const r = await runGh(ghNewsArgs(pr));
  let answer;
  try {
    answer = JSON.parse(r.stdout);
  } catch {
    throw failed(r);
  }
  if (answer?.errors?.length) throw new Error(String(answer.errors[0]?.message ?? 'GitHub answered with an error'));
  return newsOf(answer);
}

/**
 * One read of a pull request: its checks, and its news since the wake was scheduled. A wake scheduled before #2643
 * has no since, so only its checks are read.
 * @param {{ repo: string, number: number, since?: number }} pr
 */
export async function readPr(pr) {
  const [checks, news] = await Promise.all([readChecks(pr), pr.since ? readNews({ ...pr, since: pr.since }) : []]);
  return { checks, news };
}

/** Whether gh is on this computer’s PATH, so a checks wake can be read at all. @param {string} [path] */
export function hasGh(path = process.env.PATH ?? '') {
  const name = process.platform === 'win32' ? 'gh.exe' : 'gh';
  return path.split(delimiter).some((dir) => dir !== '' && existsSync(join(dir, name)));
}

const key = (/** @type {string} */ id) => `${id}:checks`;
/** Each wake’s reads in a row that gh couldn’t answer, by its id. */
const misses = new Map();
/**
 * When each agent last read a pull request’s news, by its session and the pull request: the time of its checks wake’s
 * latest read. Kept in memory, so after a restart a call starts from itself.
 */
const heard = new Map();
const heardKey = (/** @type {string} */ sessionId, /** @type {string} */ name) => `${sessionId}:${name}`;

/**
 * Where a new checks wake’s news starts (#2643): from the latest read of this agent’s last checks wake on the pull
 * request, if it had one, so a review between that wake firing and this call isn’t lost; else from now. GitHub’s
 * times are whole seconds, so it starts at that second’s start: news in the same second isn’t missed.
 * @param {string} sessionId @param {{ repo: string, number: number }} pr @param {number} [now]
 */
export function sinceFor(sessionId, pr, now = Date.now()) {
  const k = heardKey(sessionId, checksName(pr));
  const last = heard.get(k);
  heard.delete(k);
  return Math.floor(Math.min(last ?? now, now) / 1000) * 1000;
}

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
  rt.timers.set(key(sc.id), setTimeout(() => pollChecks(rt, sc.id, fire), POLL_MS).unref());
}

/**
 * One read of a wake’s pull request: with nothing new, it reads again later; with its checks ended, a review or a label
 * change, the wake fires now, its note saying what. A read gh can’t answer is tried again, up to READ_TRIES in a row,
 * and then the wake fires saying why, so the agent can look itself; a pull request that doesn’t exist fires at once.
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
  let found;
  try {
    const got = await read(sc.checks);
    heard.set(heardKey(sc.sessionId, name), readAt);
    found = whatsNew(name, sc.checks, got);
    misses.delete(id);
    if (found === null) return armChecks(rt, rt.store.pending.schedule(id) ?? sc, fire);
  } catch (err) {
    const why = String(err?.message ?? err);
    const tries = (misses.get(id) ?? 0) + 1;
    misses.set(id, tries);
    if (tries < READ_TRIES && !NO_SUCH_PR.test(why)) return armChecks(rt, rt.store.pending.schedule(id) ?? sc, fire);
    found = `Postbox couldn’t read ${name}’s checks: ${cutText(why, 300)}`;
  }
  misses.delete(id);
  // Read again after the wait: a cancel, or the time limit firing, while gh ran settles it.
  const now = rt.store.pending.schedule(id);
  if (!now || now.running) return;
  const at = Date.now();
  rt.store.emit('schedule', { ...now, at, note: [now.note, found].filter(Boolean).join(' ') });
  if (now.itemId) rt.threads.patchItem(now.threadId, now.itemId, { at });
  fire(rt, id);
}
