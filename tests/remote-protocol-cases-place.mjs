// The cases of the messages for a temporary agent’s folder on a host (#1614; shared/remote-protocol-place.mjs), beside the
// rest in remote-protocol-cases.mjs.

const dir = '/home/user/postbox-work/children/th_1-brisk-otter';
const place = { folder: `${dir}/web`, dir, repo: '/srv/app', branch: 'postbox/brisk-otter', base: 'a'.repeat(40), repos: ['/srv/app', '/home/user/app'] };
const open = { id: 'p1', do: 'open', folder: '/srv/app/web', name: 'th_1-brisk-otter', branch: 'postbox/brisk-otter' };
const close = { id: 'p1', do: 'close', place, message: 'What @brisk-otter left' };
const left = { branch: 'postbox/brisk-otter', files: ['a.txt'], more: 0 };

export const PLACE_CASES = /** @type {Record<string, Record<string, { ok: any, bad: [any, RegExp][] }>>} */ ({
  'postbox-to-daemon': {
    place: {
      ok: open,
      bad: [
        [{ ...open, do: 'move' }, /place\.do must be one of open, close, drop, forget/],
        [{ ...open, folder: 'app' }, /place\.folder/],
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
      ],
    },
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
        [{ id: 'p1', kept: 'brain/x' }, /placed\.kept/],
        [{ id: 'p1', why: '' }, /placed\.why/],
      ],
    },
  },
});
