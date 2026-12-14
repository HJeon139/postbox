// Reviews as Postbox kept them before their comments had a journal: each item has its threads (#2217).

export const TEXT = ['# Plan', '', 'We index first.', 'Then we cache.', 'Last line.'].join('\n');
/** @param {any[]} threads @param {any} [more] @param {any} [block] @returns {any} */
export const review = (threads, more, block) => ({
  id: 'it',
  kind: 'block',
  valid: true,
  sessionId: 'se',
  at: 1,
  handle: 'author',
  revision: 3,
  ...more,
  block: { id: 'plan', type: 'review', format: 'markdown', content: TEXT, threads, ...block },
});
export const said = (/** @type {string} */ text, author = '@critic') => ({ author, text });

/** A review with threads in every state, some filed under an older revision. @param {(n: number) => number} r @param {number} size */
export function madeReview(r, size) {
  /** @type {{ revision: number, threads: any[] }[]} */
  const past = [
    { revision: 1, threads: [] },
    { revision: 2, threads: [] },
  ];
  const threads = Array.from({ length: size }, (_v, i) => {
    const id = i === 3 ? '__proto__' : `t-${i}`;
    const gone = r(3) === 0;
    const status = ['open', 'addressed', 'resolved', gone ? 'outdated' : 'open'][r(4)];
    if (r(2)) past[r(2)].threads.push({ id, line: 1 + r(5) });
    return {
      id,
      status,
      line: 1 + r(7), // some are past the text’s end
      ...(gone ? { outdated: { revision: 1 + r(2), excerpt: `was ${i}`, row: r(3) } } : {}),
      comments: Array.from({ length: 1 + r(4) }, (_w, k) => said(`${i}.${k} é🙂\n"\\"`, ['@critic', '@author', 'you'][r(3)])),
    };
  });
  return review(threads, { past });
}
