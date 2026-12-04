// Checks that every browser spec fails when its page throws or logs an error (tests/AGENTS.md, “Browser specs”). A
// spec gets that from failOnPageErrors (tests/browser/postbox.mjs), called by the spec itself or by a fixture it calls
// (live-scripts.mjs, hold-still-fixture.mjs, review-app-region-fixture.mjs). It was a habit, not a rule: a spec that
// left the call out still passed, and so did every error its page logged (#2097).
//
// An installer is failOnPageErrors, or any function a helper in tests/browser/ exports whose body calls it. A spec must
// call one. A spec that can’t, because its pages throw on purpose or it opens no page, says so in its first 20 lines:
// `lint-allow-file page-errors: <reason>`. `npm run lint:project` runs it.

import { fileURLToPath } from 'node:url';
import { codeOnly, files, isEntry, read, report } from './lint-lib.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RULE = 'page-errors';
const CHECK = 'failOnPageErrors';
const ALLOW = new RegExp(`//.*lint-allow-file ${RULE}:\\s*\\S`);
const MESSAGE = `This spec never calls ${CHECK}(test), nor a fixture that does, so an error its page throws or logs passes. Call it, or say why not with “lint-allow-file ${RULE}: <reason>” in the first 20 lines (#2097).`;

/**
 * The functions that install the check: failOnPageErrors, and each exported function of a helper whose body calls it.
 * A call belongs to the last exported function that starts before it. @param {string[]} sources  the helpers’ text
 */
export function installers(sources) {
  const names = new Set([CHECK]);
  for (const src of sources) {
    const code = codeOnly(src);
    const starts = [...code.matchAll(/^export\s+(?:async\s+)?function\s+(\w+)/gm)];
    for (const call of code.matchAll(new RegExp(`\\b${CHECK}\\s*\\(`, 'g'))) {
      const owner = starts.findLast((s) => s.index < call.index);
      if (owner) names.add(owner[1]);
    }
  }
  return names;
}

/**
 * A finding for a spec that calls no installer and carries no allow. Comments and strings don’t count as a call.
 * @param {string} text @param {string} file @param {Set<string>} names  from installers()
 */
export function checkSpec(text, file, names) {
  const called = new RegExp(`\\b(?:${[...names].join('|')})\\s*\\(`).test(codeOnly(text));
  // Only the file’s own allow, with its reason: an allow for one line says nothing of a whole spec.
  const excused = text
    .split('\n')
    .slice(0, 20)
    .some((l) => ALLOW.test(l));
  if (called || excused) return [];
  return [{ file, line: 1, message: MESSAGE }];
}

if (isEntry(import.meta.url, process.argv[1])) {
  const all = files(ROOT, ['tests/browser'], ['.mjs']);
  const specs = all.filter((f) => f.endsWith('.spec.mjs'));
  const names = installers(all.filter((f) => !f.endsWith('.spec.mjs')).map((f) => read(ROOT, f)));
  const findings = specs.flatMap((f) => checkSpec(read(ROOT, f), f, names));
  // A run that found no spec to check checked nothing: that’s a failure of the lint, not a pass.
  if (!specs.length) findings.push({ file: 'tests/browser', line: 1, message: 'No browser spec was found to check.' });
  report('lint-specs', findings);
}
