// The tokens and keys the privacy check finds (tools/privacy-check.mjs, #2569): every shape Postbox hides in its
// permissions panel (server/key-shapes.mjs), so the two lists can’t drift apart, and two more a published text can hold.

import { KEY_SHAPES } from '../server/key-shapes.mjs';

// A Bearer token (RFC 6750’s characters, the scheme in either case), 20 characters or more, so “Bearer token” in prose,
// “<token>” and a shell’s “$TOKEN” aren’t one (#696).
const BEARER = /\b[Bb]earer[ \t]+[A-Za-z0-9._~+/-]{20,}=*/g;

// The start of a fine-grained GitHub token: `gh auth status` prints its first 22 characters and masks the rest. They
// aren’t enough to use it, but they say which token it is.
const GITHUB_PART = /\bgithub_pat_[A-Za-z0-9]{20,}/g;

/**
 * Each token in a text, once: a JWT after “Bearer” matches two shapes, and is one token. Its value stays with the
 * caller, which reports only the kind and the line.
 * @param {string} content
 * @returns {{ kind: string, value: string, index: number }[]}
 */
export function tokensIn(content) {
  const all = [BEARER, GITHUB_PART, ...KEY_SHAPES].flatMap((shape) => [...content.matchAll(shape)]);
  all.sort((a, b) => a.index - b.index || b[0].length - a[0].length);
  const found = [];
  let end = 0;
  for (const match of all) {
    if (match.index >= end) found.push({ kind: 'token', value: match[0], index: match.index });
    end = Math.max(end, match.index + match[0].length);
  }
  return found;
}
