// This helper holds a request’s answer back until the spec lets it go, after the server has handled the request, so
// a spec can make an answer arrive after a later event, tab switch or edit on every run (#2725, #2766).

/**
 * Holds the answer of each request `held` picks until release(), after the server has handled it. fetched resolves
 * once the first one has been handled. With fail, the request never reaches the server, and release() fails it as a
 * dropped connection does. With refuse, it never reaches the server either, and release() answers it with that.
 * @param {import('@playwright/test').Page} page @param {string} url
 * @param {(request: import('@playwright/test').Request) => boolean} held
 * @param {{ fail?: boolean, refuse?: { status: number, json: any } }} [opts]
 */
export async function holdAnswers(page, url, held, { fail = false, refuse } = {}) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => {
    release = () => r(undefined);
  });
  /** @type {() => void} */
  let markFetched = () => {};
  const fetched = new Promise((r) => {
    markFetched = () => r(undefined);
  });
  await page.route(url, async (route) => {
    // Another hold on the same address may want it.
    if (!held(route.request())) return route.fallback();
    if (fail) {
      markFetched();
      await gate;
      return route.abort('connectionreset');
    }
    if (refuse) {
      markFetched();
      await gate;
      return route.fulfill(refuse);
    }
    const response = await route.fetch();
    markFetched();
    await gate;
    await route.fulfill({ response });
  });
  return { release, fetched };
}
