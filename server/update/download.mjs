// One file of a release, asked of GitHub with a plain GET (designs/architecture/live-update.md, “Looking for a release”):
// no cookie, no version and no identifier, only to the hosts named, and never more than the limit, which holds while it
// arrives.

const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** The answer’s bytes, up to the limit. @param {Response} res @param {number} limit */
async function read(res, limit) {
  const parts = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += part.length;
    if (size > limit) throw new Error(`The file is larger than ${limit} bytes.`);
    parts.push(part);
  }
  return Buffer.concat(parts, size);
}

/**
 * Throws for anything but the whole file, with the answer’s `status` when there was one.
 * @param {string} url
 * @param {{ from: { protocol: string, hosts: string[] }, limit: number, timeoutMs: number, signal?: AbortSignal }} o  timeoutMs: for all of it
 * @returns {Promise<Buffer>}
 */
export async function download(url, { from, limit, timeoutMs, signal }) {
  const late = AbortSignal.timeout(timeoutMs);
  const ends = signal ? AbortSignal.any([signal, late]) : late;
  let at = new URL(url);
  for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
    if (at.protocol !== from.protocol || !from.hosts.includes(at.host)) throw new Error('GitHub sent Postbox to another address.');
    const res = await fetch(at, { redirect: 'manual', signal: ends, headers: { 'user-agent': 'postbox', 'accept-encoding': 'identity' } });
    if (res.status === 200) return await read(res, limit);
    await res.body?.cancel();
    const to = res.headers.get('location');
    if (!REDIRECTS.has(res.status) || !to) throw Object.assign(new Error(`GitHub answered ${res.status}.`), { status: res.status });
    at = new URL(to, at);
  }
  throw new Error('GitHub sent Postbox on too many times.');
}
