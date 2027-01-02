// lint-models: no dated model id in a string in server/, shared/ or app/, since models come and go and each harness lists
// its own (designs/architecture/model-tiers.md, “What holds it”). Comments may name one. The one table allowed by name
// says which saved agents move to a tier, and never what one runs.
//
//   node tools/lint-models.mjs

import { fileURLToPath } from 'node:url';
import { files, isEntry, read, report, scan } from './lint-lib.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED = 'server/saved-models.mjs';
/** A family with a version: claude-opus-5-5, claude-3-5-haiku, gpt-6-luna, gemini-3.8-flash. */
const DATED = /\b(?:claude-(?:[a-z]+-)?|gpt-|gemini-)\d(?:[\w.-]*\w)?/;

/** @param {string} text @param {string} file */
export function checkModels(text, file) {
  if (file === ALLOWED) return [];
  const tokens = file.endsWith('.json') ? text.split('\n').map((l, n) => ({ kind: 'string', text: l, line: n + 1 })) : scan(text);
  return tokens.flatMap((t) => {
    const id = t.kind === 'comment' ? null : DATED.exec(t.text);
    if (!id) return [];
    const line = t.line + t.text.slice(0, id.index).split('\n').length - 1;
    return [{ file, line, message: `Names the model ${id[0]}. Use a tier (shared/model-tiers.mjs), or a model its harness lists.` }];
  });
}

if (isEntry(import.meta.url, process.argv[1])) {
  const shipped = files(ROOT, ['server', 'shared', 'app'], ['.js', '.mjs', '.json', '.html'], ['app/kit/vendor']);
  report(
    'lint-models',
    shipped.flatMap((f) => checkModels(read(ROOT, f), f)),
  );
}
