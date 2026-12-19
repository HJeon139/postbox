// A review as an agent reads all of it (#2217): read_message, then every page each answer names, once each.

/** @param {any} tools  an agent’s, from rt.toolsFor @param {string} id @returns {Promise<{ ok: boolean, message: string }>} */
export async function readAll(tools, id) {
  const first = await tools.read_message({ id });
  if (!first.ok) return first;
  const read = [first.message];
  const seen = new Set();
  for (let i = 0; i < read.length; i++)
    for (const [, cursor] of read[i].matchAll(/cursor: "([^"]+)"/g)) {
      if (seen.has(cursor)) continue;
      seen.add(cursor);
      const page = await tools.read_message({ id, cursor });
      if (!page.ok) return page;
      read.push(page.message);
    }
  return { ok: true, message: read.join('\n\n') };
}
