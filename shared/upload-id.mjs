// The id a page gives an upload (#2064): “up_”, the page’s own 12 characters, “_”, and the upload’s.

/** How much of an id says which page it’s from. */
export const PAGE_CHARS = 'up_'.length + 12;

const random = () => crypto.randomUUID().replaceAll('-', '');

/** What makes a page’s upload ids. */
export function uploadIds() {
  const page = `up_${random().slice(0, 12)}`;
  return () => `${page}_${random()}`;
}
