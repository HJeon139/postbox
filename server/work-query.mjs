// Server-side secondary position indexes on a conversation’s work list (#2117; designs/architecture/work-ledger.md,
// “Lookups in a work list”): file by path, command by toolUseId, branches by name, and commits by 7-character sha prefix.

const SHA_PREFIX = 7;
/** How far back newestCommit looks, so its cost doesn’t grow with the room. */
const NEWEST_COMMITS = 50;

/**
 * @typedef {{
 *   files: { seen: number, byPath: Map<string, number> } | null,
 *   commands: { seen: number, byToolUseId: Map<string, number> } | null,
 *   branches: { seen: number, byName: Map<string, number[]> } | null,
 *   commits: { seen: number, byPrefix: Map<string, number[]>, short: number[], all: number[] } | null,
 * }} WorkIndexes
 */

/** @type {WeakMap<readonly any[], WorkIndexes>} */
const indexes = new WeakMap();
let posBuilds = 0;

/** @param {Map<string, number[]>} map @param {string} key @param {number} p */
function pushAt(map, key, p) {
  const list = map.get(key);
  if (list) list.push(p);
  else map.set(key, [p]);
}

/** @param {readonly any[]} entries @returns {WorkIndexes} */
function holderFor(entries) {
  let h = indexes.get(entries);
  if (!h) {
    h = { files: null, commands: null, branches: null, commits: null };
    indexes.set(entries, h);
  }
  return h;
}

/** @param {readonly any[]} entries @param {boolean} [force] */
function filesIndex(entries, force = false) {
  const h = holderFor(entries);
  let ix = force ? null : h.files;
  if (!ix || ix.seen > entries.length) {
    posBuilds++;
    ix = { seen: 0, byPath: new Map() };
    h.files = ix;
  }
  for (; ix.seen < entries.length; ix.seen++) {
    const e = entries[ix.seen];
    if (e?.kind === 'file' && e.path && !ix.byPath.has(e.path)) ix.byPath.set(e.path, ix.seen);
  }
  return ix;
}

/** @param {readonly any[]} entries @param {boolean} [force] */
function commandsIndex(entries, force = false) {
  const h = holderFor(entries);
  let ix = force ? null : h.commands;
  if (!ix || ix.seen > entries.length) {
    posBuilds++;
    ix = { seen: 0, byToolUseId: new Map() };
    h.commands = ix;
  }
  for (; ix.seen < entries.length; ix.seen++) {
    const e = entries[ix.seen];
    if (e?.kind === 'command' && e.toolUseId && !ix.byToolUseId.has(e.toolUseId)) ix.byToolUseId.set(e.toolUseId, ix.seen);
  }
  return ix;
}

/** @param {readonly any[]} entries @param {boolean} [force] */
function branchesIndex(entries, force = false) {
  const h = holderFor(entries);
  let ix = force ? null : h.branches;
  if (!ix || ix.seen > entries.length) {
    posBuilds++;
    ix = { seen: 0, byName: new Map() };
    h.branches = ix;
  }
  for (; ix.seen < entries.length; ix.seen++) {
    const e = entries[ix.seen];
    if (e?.kind === 'branch' && e.name) pushAt(ix.byName, e.name, ix.seen);
  }
  return ix;
}

/** @param {readonly any[]} entries @param {boolean} [force] */
function commitsIndex(entries, force = false) {
  const h = holderFor(entries);
  let ix = force ? null : h.commits;
  if (!ix || ix.seen > entries.length) {
    posBuilds++;
    ix = { seen: 0, byPrefix: new Map(), short: [], all: [] };
    h.commits = ix;
  }
  for (; ix.seen < entries.length; ix.seen++) {
    const e = entries[ix.seen];
    if (e?.kind === 'commit' && typeof e.sha === 'string' && e.sha) {
      ix.all.push(ix.seen);
      if (e.sha.length >= SHA_PREFIX) pushAt(ix.byPrefix, e.sha.slice(0, SHA_PREFIX), ix.seen);
      else ix.short.push(ix.seen);
    }
  }
  return ix;
}

/** The newest commit that passes, of the last NEWEST_COMMITS recorded. @param {readonly any[]} entries @param {(e: any) => boolean} passes */
function newestCommitIn(entries, passes) {
  const last = () => commitsIndex(entries).all.slice(-NEWEST_COMMITS);
  if (last().some((p) => entries[p]?.kind !== 'commit')) commitsIndex(entries, true);
  const p = last().findLast((at) => passes(entries[at]));
  return p === undefined ? null : entries[p];
}

/**
 * Lazy, per-kind O(1) / prefix-indexed lookups over one conversation’s work entries (#2117).
 * @param {readonly any[]} entries
 */
export function workQuery(entries) {
  return {
    /** @param {string} path */
    fileByPath(path) {
      let ix = filesIndex(entries);
      let p = ix.byPath.get(path);
      if (p !== undefined && (entries[p]?.kind !== 'file' || entries[p]?.path !== path)) {
        ix = filesIndex(entries, true);
        p = ix.byPath.get(path);
      }
      return p === undefined ? null : (entries[p] ?? null);
    },
    /** @param {string} toolUseId */
    commandByToolUseId(toolUseId) {
      let ix = commandsIndex(entries);
      let p = ix.byToolUseId.get(toolUseId);
      if (p !== undefined && (entries[p]?.kind !== 'command' || entries[p]?.toolUseId !== toolUseId)) {
        ix = commandsIndex(entries, true);
        p = ix.byToolUseId.get(toolUseId);
      }
      return p === undefined ? null : (entries[p] ?? null);
    },
    /** @param {string} name */
    branchesByName(name) {
      let ix = branchesIndex(entries);
      let list = ix.byName.get(name);
      if (list?.some((p) => entries[p]?.kind !== 'branch' || entries[p]?.name !== name)) {
        ix = branchesIndex(entries, true);
        list = ix.byName.get(name);
      }
      return list ? list.map((p) => entries[p]) : [];
    },
    /** @param {string} sha */
    commitsMatching(sha) {
      if (!sha) return [];
      const prefix = sha.length >= SHA_PREFIX ? sha.slice(0, SHA_PREFIX) : null;
      const bucketOf = (/** @type {ReturnType<typeof commitsIndex>} */ ix) =>
        prefix ? { prefixed: ix.byPrefix.get(prefix) ?? [], short: ix.short } : { prefixed: [], short: ix.all };
      const stale = (/** @type {{ prefixed: number[], short: number[] }} */ b) =>
        b.prefixed.some(
          (p) => entries[p]?.kind !== 'commit' || typeof entries[p]?.sha !== 'string' || !entries[p].sha.startsWith(/** @type {string} */ (prefix)),
        ) || b.short.some((p) => entries[p]?.kind !== 'commit' || typeof entries[p]?.sha !== 'string' || (prefix && entries[p].sha.length >= SHA_PREFIX));
      let ix = commitsIndex(entries);
      let b = bucketOf(ix);
      if (stale(b)) {
        ix = commitsIndex(entries, true);
        b = bucketOf(ix);
      }
      const out = [];
      for (const p of [...b.prefixed, ...b.short]) {
        const e = entries[p];
        if (e?.sha && (e.sha.startsWith(sha) || sha.startsWith(e.sha))) out.push(e);
      }
      return out;
    },
    newestCommit: (/** @type {(e: any) => boolean} */ passes) => newestCommitIn(entries, passes),
  };
}

/** How many per-kind work indexes have been built from scratch (tests read it). */
export function workIndexBuilds() {
  return posBuilds;
}
