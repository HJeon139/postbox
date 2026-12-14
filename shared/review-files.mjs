// The files option renderMarkdown takes for a review block (#780, note as_BkHPLMds v3, §4): each attached file under
// its name and its kept ref, with the item’s route as a same-origin path, so the image loads at either host spelling
// and Cross-Origin-Resource-Policy never blocks the page’s own load. The URL comes only from the item’s ids and the
// stored copy’s id, or for one from before copies (#2219) its SHA-256, never from text in the content.

/**
 * How Markdown can write a file’s name or path as an image’s address: as it is, or, with a space in it, in angle
 * brackets or percent-encoded. @param {string} name  well-formed, as cleanSaid leaves it
 */
export const spellings = (name) => [name, `<${name}>`, encodeURI(name)];

/**
 * A file the review couldn’t take (#2219) is under the same names, with why in place of its URL.
 * @param {string} threadId @param {{ id: string, files?: { name: string, ref: string|null, copy?: string, sha256: string, type?: string, width?: number, height?: number, moves?: boolean }[],
 *   skipped?: { name: string, ref: string|null, why: string }[] }} item
 * @returns {Record<string, { url: string, width?: number, height?: number, video: boolean, svg: boolean, copy: string, name: string, moves: boolean } | { why: string }> | undefined}  copy: what tells its bytes from another file’s; undefined when it has none
 */
export function reviewFileKeys(threadId, item) {
  const files = item?.files ?? [];
  const skipped = item?.skipped ?? [];
  if (!files.length && !skipped.length) return undefined;
  // No prototype, so a file named __proto__ is a key like any other.
  const keys = Object.create(null);
  const at = (f) => ({
    url: `/api/threads/${encodeURIComponent(threadId)}/items/${encodeURIComponent(item.id)}/files/${encodeURIComponent(f.name)}?${f.copy ? `copy=${encodeURIComponent(f.copy)}` : `sha=${encodeURIComponent(f.sha256)}`}`,
    width: f.width,
    height: f.height,
    video: f.type?.startsWith('video/') ?? false,
    svg: f.type === 'image/svg+xml',
    copy: f.copy ?? f.sha256,
    name: f.name,
    // A GIF from before Postbox looked may move.
    moves: f.moves ?? f.type === 'image/gif',
  });
  // A file the review took wins over a skipped one of the same name.
  for (const { name, ref, why } of skipped) for (const s of [name, ref]) if (s) for (const key of spellings(s)) keys[key] = { why };
  // Refs first, then names: when one file’s ref is another’s name, the name wins.
  for (const f of files) if (f.ref) keys[f.ref] = at(f);
  for (const f of files) keys[f.name] = at(f);
  return keys;
}
