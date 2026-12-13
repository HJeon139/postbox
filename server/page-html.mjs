// The page’s HTML names the build that served it (data-build), so a page open through an update knows its own code is
// another build’s than the server’s (app/js/page-version.mjs).

/** A build as the page’s HTML names it. @param {{ version: string, commit: string | null }} build */
const stampOf = ({ version, commit }) => `${version} ${commit ?? ''}`.trim().replace(/[^\w.+ -]/g, '');

/**
 * What served-files.mjs’s file() makes of the page’s HTML for a build: key tells one build’s from another’s in its cache.
 * @param {{ version: string, commit: string | null }} build @returns {{ key: string, of: (data: Buffer) => Buffer }}
 */
export const stamped = (build) => ({
  key: stampOf(build),
  of: (data) => Buffer.from(data.toString().replace('<html lang="en">', `<html lang="en" data-build="${stampOf(build)}">`)),
});
