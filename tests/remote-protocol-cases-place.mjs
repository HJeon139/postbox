// The cases of the messages for a temporary agent’s folder on a host (#1614; shared/remote-protocol-place.mjs), and of a file
// that moves a chunk at a time (#2592; shared/remote-protocol-transfer.mjs), beside the rest in remote-protocol-cases.mjs.

const dir = '/home/user/postbox-work/children/th_1-brisk-otter';
const place = { folder: `${dir}/web`, dir, repo: '/srv/app', branch: 'postbox/brisk-otter', base: 'a'.repeat(40), repos: ['/srv/app', '/home/user/app'] };
const open = { id: 'p1', do: 'open', folder: '/srv/app/web', name: 'th_1-brisk-otter', branch: 'postbox/brisk-otter' };
const close = { id: 'p1', do: 'close', place, message: 'What @brisk-otter left' };
const left = { branch: 'postbox/brisk-otter', files: ['a.txt'], more: 0 };
const transfer = '0b1c2d3e-4f50-4617-8899-aabbccddeeff';
const arrive = {
  id: 'p1',
  do: 'arrive',
  name: 'th_1-brisk-otter',
  branch: 'postbox/brisk-otter',
  key: 'b'.repeat(40),
  base: 'a'.repeat(40),
  prefix: 'web/',
  settings: [{ at: 'web/', text: '{}' }],
  repos: ['/srv/app'],
  transfer,
};
const put = { transfer, offset: 0, size: 3, sha256: 'a'.repeat(64), base64: 'YWJj' };
export const kept = { dir: '/home/user/postbox-work/children/kept/brisk-otter', files: ['scratch/report.md'], more: 0 };
export const leftKept = { ...left, kept };

export const PLACE_CASES = /** @type {Record<string, Record<string, { ok: any, bad: [any, RegExp][] }>>} */ ({
  'postbox-to-daemon': {
    place: {
      ok: open,
      bad: [
        [{ ...open, do: 'move' }, /place\.do must be one of open, close, drop, forget/],
        [{ ...open, folder: 'app' }, /place\.folder/],
        [{ id: 'p1', do: 'observe', folder: '/srv/app', commits: ['--output=x'] }, /place\.commits\[0\] must be a commit ID/],
        [{ id: 'p1', do: 'observe', folder: '/srv/app', commits: Array(17).fill('a'.repeat(40)) }, /place\.commits has 17 entries/],
        [{ ...open, name: '../x' }, /place\.name must be a folder’s name/],
        [{ ...open, name: '-x' }, /place\.name must be a folder’s name/],
        [{ ...open, branch: 'main' }, /place\.branch must be a branch Postbox named/],
        [{ ...open, branch: 'postbox/--force' }, /place\.branch must be a branch Postbox named/],
        [{ ...open, id: '' }, /place\.id/],
        [{ ...close, message: '' }, /place\.message/],
        [{ ...close, place: { ...place, dir: `${dir}/..` } }, /place\.place\.dir/],
        [{ ...close, place: { ...place, base: '--all' } }, /place\.place\.base must be a commit/],
        [{ ...close, place: { ...place, repos: ['app'] } }, /place\.place\.repos\[0\]/],
        [{ id: 'p1', do: 'drop' }, /place/],
        [{ id: 'p1', do: 'forget', harness: 'kiro-cli', session: 'a' }, /place\.harness/],
        [{ id: 'p1', do: 'forget', harness: 'codex', session: '../x' }, /place\.session must be a session’s id/],
        [{ id: 'p1', do: 'forget', harness: 'codex' }, /place/],
        [{ id: 'p1', do: 'forget-kept', conversation: '../x' }, /place\.conversation must be a conversation’s id/],
        [{ id: 'p1', do: 'forget-kept' }, /place/],
        [{ id: 'p1', do: 'ignored', place, paths: ['scratch/draft.md'] }, /place\.paths\[0\]/],
        [{ id: 'p1', do: 'ignored', place, paths: Array(51).fill('/srv/app/a.txt') }, /place\.paths has 51 entries/],
        [{ id: 'p1', do: 'ignored', place: { ...place, dir: `${dir}/..` }, paths: [] }, /place\.place\.dir/],
        [{ id: 'p1', do: 'ignored', place: { ...place, repos: [] }, paths: [] }, /place\.place\.repos must name the repository’s top/],
        [{ ...close, place: { ...place, repos: [] } }, /place\.place\.repos must name the repository’s top/],
        // Moving one to another computer (#2592; shared/remote-protocol-move.mjs).
        [{ id: 'p1', do: 'snapshot', folder: 'app', name: 'n', branch: 'postbox/n' }, /place\.folder/],
        [{ ...arrive, repos: [] }, /place\.repos must name the repository’s top/],
        [{ id: 'p1', do: 'snapshot', folder: '/srv/app', name: 'n', branch: 'main' }, /place\.branch/],
        [{ id: 'p1', do: 'bundle', repo: '/srv/app', name: 'n', base: 'a'.repeat(40), have: ['HEAD'] }, /place\.have\[0\] must be a commit/],
        [
          { id: 'p1', do: 'take', repo: '/srv/app', name: 'n', base: 'a'.repeat(40), branch: 'postbox/n', transfer: '../x' },
          /place\.transfer must be a transfer’s id/,
        ],
        [{ id: 'p1', do: 'take', repo: '/srv/app', name: 'n', base: 'HEAD', branch: 'postbox/n' }, /place\.base must be a commit/],
        [{ id: 'p1', do: 'have', key: '../../etc' }, /place\.key must be a commit/],
        [{ ...arrive, prefix: '../' }, /place\.prefix must be a path in the repository/],
        [{ ...arrive, prefix: '/etc/' }, /place\.prefix must be a path in the repository/],
        [{ ...arrive, settings: [{ at: '../', text: '{}' }] }, /place\.settings\[0\]\.at/],
        [{ ...arrive, branch: 'main' }, /place\.branch must be a branch Postbox named/],
        [{ ...close, back: false }, /place\.back must be true/],
        [{ id: 'p1', do: 'taken' }, /place/],
      ],
    },
    // A file that moves a chunk at a time (#2592; shared/remote-protocol-transfer.mjs).
    'file-put': {
      ok: put,
      bad: [
        [{ ...put, transfer: '../x' }, /file-put\.transfer must be a transfer’s id/],
        [{ ...put, offset: 1 }, /runs past the file’s size/],
        [{ ...put, base64: 'YWJ' }, /file-put\.base64 must be a chunk’s bytes in base64/],
        [{ ...put, sha256: 'A'.repeat(64) }, /file-put\.sha256/],
        [{ ...put, size: 9 }, /only with its last chunk/],
        [{ ...put, size: -1 }, /file-put\.size/],
        // A chunk past 256 KiB, within the file’s size, and within a large declared one.
        [{ transfer, offset: 0, size: 2 * 262_144, base64: Buffer.alloc(262_144 + 3).toString('base64') }, /must be at most 262144 bytes/],
        [{ transfer, offset: 0, size: 2 ** 31, base64: Buffer.alloc(262_144 + 3).toString('base64') }, /must be at most 262144 bytes/],
      ],
    },
    'file-read': {
      ok: { transfer, offset: 0 },
      bad: [
        [{ transfer, offset: -1 }, /file-read\.offset/],
        [{ transfer, offset: 0, path: '/etc/passwd' }, /path/],
      ],
    },
    'file-end': { ok: { transfer }, bad: [[{ transfer: 'x' }, /file-end\.transfer/]] },
  },
  'daemon-to-postbox': {
    placed: {
      ok: { id: 'p1', place },
      bad: [
        [{ place }, /id/],
        [{ id: 'p1', place: { ...place, branch: 'main' } }, /placed\.place\.branch/],
        [{ id: 'p1', place: { ...place, without: [''] } }, /placed\.place\.without\[0\]/],
        [{ id: 'p1', left: { ...left, files: Array(51).fill('a') } }, /placed\.left\.files/],
        [{ id: 'p1', left: { ...left, more: -1 } }, /placed\.left\.more/],
        [{ id: 'p1', left: 'none' }, /placed\.left must be an object/],
        [{ id: 'p1', left: { ...left, kept: { ...kept, dir: 'kept/x' } } }, /placed\.left\.kept\.dir/],
        [{ id: 'p1', left: { ...left, kept: { ...kept, files: [''] } } }, /placed\.left\.kept\.files\[0\]/],
        [{ id: 'p1', left: { ...left, kept: { ...kept, more: 1.5 } } }, /placed\.left\.kept\.more/],
        [{ id: 'p1', left: { ...left, kept: 'x' } }, /placed\.left\.kept must be an object/],
        [{ id: 'p1', kept: 'brain/x' }, /placed\.kept/],
        [{ id: 'p1', why: '' }, /placed\.why/],
        [{ id: 'p1', ignored: ['scratch/draft.md'] }, /placed\.ignored\[0\]/],
        [{ id: 'p1', place: { ...place, repos: [] } }, /placed\.place\.repos must name the repository’s top/],
        [{ id: 'p1', bundle: { transfer: 'x', size: 1, sha256: 'a'.repeat(64) } }, /placed\.bundle\.transfer/],
        [{ id: 'p1', have: ['x'] }, /placed\.have\[0\] must be a commit/],
        [{ id: 'p1', snap: { repo: '/srv/app', prefix: '', base: 'a'.repeat(40), key: 'b'.repeat(40), repos: [], settings: [], extra: 1 } }, /extra/],
        [
          { id: 'p1', snap: { repo: '/srv/app', prefix: '', base: 'a'.repeat(40), key: 'b'.repeat(40), repos: [], settings: [] } },
          /placed\.snap\.repos must name the repository’s top/,
        ],
      ],
    },
    'file-took': { ok: { transfer, offset: 0, next: 3 }, bad: [[{ transfer, offset: 0, next: 1.5 }, /file-took\.next/]] },
    'file-chunk': { ok: { transfer, offset: 0, base64: 'YWJj' }, bad: [[{ transfer, offset: 0, base64: 'Y' }, /file-chunk\.base64/]] },
    'file-gone': { ok: { transfer, why: 'gone' }, bad: [[{ transfer, why: '' }, /file-gone\.why/]] },
  },
});
