// The old values a Work overview needs for a patch to an entry that its page hasn’t loaded.
// They come from the public ledger. In particular, keep the metadata that tells whether files
// changed, but omit any references to copies or logs that the overview doesn’t use.

import { cutText } from './text-parts.mjs';

/** The bounded command row sent to and drawn by compact Work. */
export function workCommandPreview({ id, state, turnId, command, exit }) {
  return { id, state, turnId, command: cutText(String(command ?? '').split('\n', 1)[0], 500), exit };
}

export function workLiveFields(entry) {
  if (!entry) return undefined;
  const { kind, id, handle } = entry;
  if (kind === 'command') {
    return { kind, handle, ...workCommandPreview(entry) };
  }
  if (kind === 'file') {
    const { rel, added, deleted, binary, lastAt, restored, tracked, outside, existed, before, after } = entry;
    const metadata = (file) => file && { exists: file.exists, sha256: file.sha256 };
    return {
      kind,
      id,
      rel,
      added,
      deleted,
      binary,
      lastAt,
      restored: Boolean(restored),
      tracked,
      outside,
      existed,
      before: metadata(before),
      after: metadata(after),
    };
  }
  if (kind === 'turn') {
    const { ms, toolCalls, costUsd, tokens } = entry;
    return { kind, id, handle, ms, toolCalls, costUsd, tokens };
  }
  return undefined;
}
