// What a checks wake reads from GitHub (#1614, #2643), with the person’s gh: a pull request’s checks, and its reviews
// and labels added or removed since a time. checks-wake.mjs decides what of it is news. Why, in
// designs/architecture/background-processes.md, “The guide and intent.md”.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const GH_TIMEOUT_MS = 30_000;
/** The most gh may print: 50 reviews at GitHub’s longest text, 65,536 characters, are over Node’s default of 1 MiB. */
const MAX_OUT = 16 * 1024 * 1024;

/** gh’s arguments, as an array: a read of the checks and nothing else. @param {{ repo: string, number: number }} pr */
export const ghChecksArgs = (pr) => ['pr', 'checks', String(pr.number), '--repo', pr.repo, '--json', 'name,bucket,completedAt'];

/**
 * GitHub’s query for a pull request’s reviews and labels added or removed since a time, each with when it happened, and
 * for its head, the head’s first parent and the commits reviewed, which say whether checks ran on work already reviewed.
 */
const NEWS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $since: DateTime!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    state
    timelineItems(since: $since, first: 50, itemTypes: [PULL_REQUEST_REVIEW, LABELED_EVENT, UNLABELED_EVENT]) { nodes {
      __typename
      ... on PullRequestReview { state submittedAt authorAssociation author { login } body comments(first: 1) { totalCount } }
      ... on LabeledEvent { createdAt label { name } }
      ... on UnlabeledEvent { createdAt label { name } }
    } }
    commits(last: 1) { nodes { commit { oid parents(first: 1) { totalCount nodes { oid } } } } }
    reviews(last: 20) { nodes { authorAssociation commit { oid } } }
  } }
}`;

/**
 * gh’s arguments for that query, as an array: the repository, number and time go in as GraphQL variables, never into it.
 * GitHub leaves out what happened in since’s own second, so it’s asked from the second before; whatsNew drops that.
 * @param {{ repo: string, number: number, since: number }} pr
 */
export function ghNewsArgs(pr) {
  const [owner, name] = pr.repo.split('/');
  const vars = [`owner=${owner}`, `name=${name}`, `since=${new Date(pr.since - 1000).toISOString()}`].flatMap((v) => ['-f', v]);
  return ['api', 'graphql', '-f', `query=${NEWS_QUERY}`, ...vars, '-F', `number=${pr.number}`];
}

/**
 * Whose reviews are news: the repository’s owner, its organization’s members and its collaborators. Changing a label
 * takes triage access already, so every label change is.
 */
const REVIEWERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/** A review’s own text, and how many comments on lines came with it, each only when there are any. @param {any} n */
function wordsOf(n) {
  const body = String(n.body ?? '').trim();
  const inline = n.comments?.totalCount;
  return { ...(body && { body }), ...(inline && { inline }) };
}

/**
 * What GitHub’s answer to that query holds, oldest first. A review still pending, so not yet submitted, isn’t news,
 * nor is one by someone outside REVIEWERS.
 * @param {any} answer @returns {{ kind: 'review' | 'labeled' | 'unlabeled', at: string, by?: string, state?: string, label?: string, body?: string, inline?: number }[]}
 */
export function newsOf(answer) {
  const nodes = answer?.data?.repository?.pullRequest?.timelineItems?.nodes ?? [];
  return nodes.flatMap((n) => {
    if (n?.__typename === 'PullRequestReview')
      return n.submittedAt && REVIEWERS.has(n.authorAssociation)
        ? [{ kind: 'review', at: n.submittedAt, by: n.author?.login ?? 'someone', state: n.state, ...wordsOf(n) }]
        : [];
    if (n?.__typename === 'LabeledEvent') return [{ kind: 'labeled', at: n.createdAt, label: n.label?.name ?? '' }];
    if (n?.__typename === 'UnlabeledEvent') return [{ kind: 'unlabeled', at: n.createdAt, label: n.label?.name ?? '' }];
    return [];
  });
}

/**
 * A pull request’s head, with the commit a merge was made into as its base, and the commits REVIEWERS reviewed.
 * @param {any} pr  GitHub’s answer @returns {{ head?: { oid: string, base?: string }, reviewed: string[] }}
 */
function commitsOf(pr) {
  const last = pr?.commits?.nodes?.[0]?.commit;
  const base = last?.parents?.totalCount > 1 && last.parents.nodes?.[0]?.oid;
  const reviews = (pr?.reviews?.nodes ?? []).filter((/** @type {any} */ r) => REVIEWERS.has(r?.authorAssociation) && r.commit?.oid);
  return { ...(last?.oid && { head: { oid: last.oid, ...(base && { base }) } }), reviewed: reviews.map((/** @type {any} */ r) => r.commit.oid) };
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
      execFile('gh', args, { env, cwd: tmpdir(), timeout: GH_TIMEOUT_MS, maxBuffer: MAX_OUT }, (err, stdout, stderr) => resolve({ err, stdout, stderr }));
    })
  );
}

const failed = (/** @type {{ err: Error | null, stderr: string }} */ r) => new Error(String(r.stderr || r.err?.message || 'gh gave no answer').trim());

/**
 * Reads the checks. gh exits 8 while checks are pending and 1 when one failed, with the JSON still written, so its
 * output is read whatever the exit code.
 * @param {{ repo: string, number: number }} pr @param {typeof runGh} [run]  gh, or a test’s stand-in
 * @returns {Promise<{ name: string, bucket: string, completedAt?: string }[]>}
 */
export async function readChecks(pr, run = runGh) {
  const r = await run(ghChecksArgs(pr));
  try {
    return JSON.parse(r.stdout);
  } catch {
    // gh says “no checks reported” on stderr, with exit code 1 and no JSON, for a pull request with none.
    if (/no checks reported/i.test(r.stderr)) return [];
    throw failed(r);
  }
}

/**
 * Reads the news since the wake was scheduled, whether the pull request is OPEN, CLOSED or MERGED, and its commits. GitHub answers a pull request that doesn’t exist with errors, and a
 * read gh exits from with an error fails, whatever JSON it wrote.
 * @param {{ repo: string, number: number, since: number }} pr @param {typeof runGh} [run]  gh, or a test’s stand-in
 */
export async function readNews(pr, run = runGh) {
  const r = await run(ghNewsArgs(pr));
  let answer;
  try {
    answer = JSON.parse(r.stdout);
  } catch {
    throw failed(r);
  }
  if (answer?.errors?.length) throw new Error(String(answer.errors[0]?.message ?? 'GitHub answered with an error'));
  if (r.err) throw failed(r);
  const pull = answer?.data?.repository?.pullRequest;
  return { news: newsOf(answer), state: pull?.state, ...commitsOf(pull) };
}

/**
 * One read of a pull request: its checks, and its news since the wake was scheduled, each on its own, so one that gh
 * can’t answer doesn’t lose the other. What wasn’t read is null, and unread says what it was and why. One with no since
 * reads only its checks.
 * @param {{ repo: string, number: number, since?: number }} pr @param {typeof runGh} [run]  gh, or a test’s stand-in
 */
export async function readPr(pr, run = runGh) {
  const [checks, news] = await Promise.allSettled([
    readChecks(pr, run),
    pr.since ? readNews({ ...pr, since: pr.since }, run) : { news: [], state: undefined, head: undefined, reviewed: undefined },
  ]);
  /** @type {{ what: string, why: string }[]} */
  const unread = [];
  if (checks.status === 'rejected') unread.push({ what: 'checks', why: String(checks.reason?.message ?? checks.reason) });
  if (news.status === 'rejected') unread.push({ what: 'reviews and labels', why: String(news.reason?.message ?? news.reason) });
  return {
    checks: checks.status === 'fulfilled' ? checks.value : null,
    news: news.status === 'fulfilled' ? news.value.news : null,
    ...(news.status === 'fulfilled' && news.value.state && { state: news.value.state }),
    ...(news.status === 'fulfilled' && news.value.head && { head: news.value.head, reviewed: news.value.reviewed }),
    unread,
  };
}

/** Whether gh is on this computer’s PATH, so a checks wake can be read at all. @param {string} [path] */
export function hasGh(path = process.env.PATH ?? '') {
  const name = process.platform === 'win32' ? 'gh.exe' : 'gh';
  return path.split(delimiter).some((dir) => dir !== '' && existsSync(join(dir, name)));
}
