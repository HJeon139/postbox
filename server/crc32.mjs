// CRC-32 (the one of zip, gzip and PNG), as node:zlib’s crc32 gives it: that came in Node 22.2, and Postbox runs on 22.0.

const TABLE = Int32Array.from({ length: 256 }, (_v, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

/** The CRC-32 of some bytes, or of those after others when it’s given theirs. @param {Uint8Array} bytes @param {number} [before] */
export function crc32(bytes, before = 0) {
  let c = ~before;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
