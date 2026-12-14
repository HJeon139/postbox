// An AVIF’s size, read from its header (#2219, designs/architecture/review-media.md, “The check”). It’s an ISO media file
// (ISO 14496-12): boxes, each its length, its name, then its data, which can be more boxes. Its picture’s size, and
// each tile’s, thumbnail’s and mask’s, is in an ispe box (ISO 23008-12), and a moving one’s in its track’s header too.
// All are read, and the largest is the picture’s, turned on its side when it has a box that says so (irot).

import { checkSize, tooLate, unreadable } from './image-check.mjs';

/** Where the sizes are, as the boxes to go through. meta’s own data starts 4 bytes in, past its version. */
const META = ['meta', 'iprp', 'ipco'];
const TRACK = ['moov', 'trak', 'tkhd'];

/** @param {Buffer} head  the file’s start, or all of it @param {number} size  the file’s length */
export function avifInfo(head, size) {
  const sizes = [...found(head, size, [...META, 'ispe']), ...found(head, size, TRACK)].map(({ name, data, end }) =>
    name === 'ispe'
      ? { width: numberAt(head, data + 4, end), height: numberAt(head, data + 8, end) }
      : // A track’s width and height end its header, each with 16 bits of fraction.
        { width: numberAt(head, end - 8, end) >>> 16, height: numberAt(head, end - 4, end) >>> 16 },
  );
  // A track with no picture, such as sound, has no size.
  const drawn = sizes.filter((s) => s.width > 0 && s.height > 0).map((s) => ({ type: /** @type {const} */ ('image/avif'), ...s }));
  if (!drawn.length) throw size > head.length ? tooLate('image/avif', head) : unreadable('image/avif', 'its header gives no width or height');
  for (const s of drawn) checkSize(s);
  const { type, width, height } = drawn.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
  // How many quarter turns, in its last two bits. avifenc writes one for a photo taken upright.
  const turned = [...found(head, size, [...META, 'irot'])].some(({ data, end }) => data < end && head[data] % 2 === 1);
  return turned ? { type, width: height, height: width } : { type, width, height };
}

/** @param {Buffer} buf @param {number} at @param {number} end */
const numberAt = (buf, at, end) => (at + 4 <= end ? buf.readUInt32BE(at) : 0);

/**
 * Each box at the end of this path. One that holds sizes and isn’t whole in the part that’s read is refused: the
 * largest could be past it. @param {Buffer} buf @param {number} size @param {string[]} path
 * @returns {Generator<{ name: string, data: number, end: number }>}
 */
function* found(buf, size, [name, ...rest], from = 0, to = size) {
  for (const box of boxes(buf, from, to)) {
    if (box.name !== name) continue;
    if (box.end > to) throw unreadable('image/avif', `its ${name} box runs past the end of what holds it`);
    if (box.end > buf.length) throw tooLate('image/avif', buf);
    if (rest.length) yield* found(buf, size, rest, box.data + (name === 'meta' ? 4 : 0), box.end);
    else yield box;
  }
}

/** The boxes between two places, as far as they’re read. @param {Buffer} buf @param {number} from @param {number} to */
function* boxes(buf, from, to) {
  for (let at = from; at + 8 <= Math.min(to, buf.length); ) {
    const short = buf.readUInt32BE(at);
    // A length of 1 is in the 8 bytes after the name, and one of 0 is to the end.
    if (short === 1 && at + 16 > buf.length) return;
    const length = short === 1 ? Number(buf.readBigUInt64BE(at + 8)) : short || to - at;
    const data = at + (short === 1 ? 16 : 8);
    if (at + length < data) return;
    yield { name: buf.toString('latin1', at + 4, at + 8), data, end: at + length };
    at += length;
  }
}
