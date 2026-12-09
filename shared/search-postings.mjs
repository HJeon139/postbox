// Document positions are appended in order. A deleted position keeps its place until the list is compacted.

/** @typedef {{ docs: number[], counts?: Map<number, number>, live: number }} List */
/** @typedef {number | List} Posting */

// A document’s tokens are added together, so a repeated word always names the last position.
/** @param {Map<string, Posting>} terms @param {string} word @param {number} doc */
export function addTerm(terms, word, doc) {
  const posting = terms.get(word);
  if (posting === undefined) {
    terms.set(word, doc);
    return;
  }
  if (typeof posting === 'number') {
    const list = posting === doc ? { docs: [doc], live: 1, counts: new Map([[doc, 2]]) } : { docs: [posting, doc], live: 2 };
    terms.set(word, list);
    return;
  }
  if (posting.docs[posting.docs.length - 1] === doc) {
    const counts = (posting.counts ??= new Map());
    counts.set(doc, (counts.get(doc) ?? 1) + 1);
    return;
  }
  posting.docs.push(doc);
  posting.live++;
}

/** @param {number[]} docs @param {number} doc */
function positionOf(docs, doc) {
  let low = 0;
  let high = docs.length;
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (Math.abs(docs[mid]) < doc) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** @param {Map<string, Posting>} terms @param {string} word @param {number} doc */
export function dropTerm(terms, word, doc) {
  const posting = terms.get(word);
  if (typeof posting !== 'object' || posting.live === 1) {
    terms.delete(word);
    return;
  }
  const position = positionOf(posting.docs, doc);
  posting.docs[position] = -doc;
  posting.counts?.delete(doc);
  if (--posting.live * 2 <= posting.docs.length) posting.docs = posting.docs.filter((id) => id > 0);
}

/** @param {Posting} posting */
export function frequency(posting) {
  return typeof posting === 'number' ? 1 : posting.live;
}

/** @param {Posting} posting */
export function* occurrences(posting) {
  if (typeof posting === 'number') {
    yield [posting, 1];
    return;
  }
  for (const doc of posting.docs) if (doc > 0) yield [doc, posting.counts?.get(doc) ?? 1];
}
