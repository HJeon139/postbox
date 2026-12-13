// The one byte range a request for a file asks for (RFC 9110, “Range”), as a video’s player asks (#2219).

/**
 * The bytes to send, at most `most` of them: the first and the last, both sent. 'none' when the range is past the end,
 * and null for the whole file: with no range, several of them, or one that can’t be read.
 * @param {string | undefined} header @param {number} size  the file’s length @param {number} most
 * @returns {{ from: number, to: number } | 'none' | null}
 */
export function rangeOf(header, size, most) {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header ?? '') ?? [];
  if (!first && !last) return null;
  if (first && last && Number(last) < Number(first)) return null;
  // With no first byte, it’s how many to send from the end.
  const from = first ? Number(first) : Math.max(0, size - Number(last));
  if (from >= size) return 'none';
  const to = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return { from, to: Math.min(to, from + most - 1) };
}
