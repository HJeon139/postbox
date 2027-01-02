// How an agent looks at a page it changed, in each turn’s facts (guide.mjs, turnFacts).
// lint-allow-file quotes: this is read by models, and straight quotes mark literal values in it.

/**
 * A reminder to look, with a browser that works on the agent’s computer, and that the person then sees it too
 * (../opened-pictures.mjs). Nothing without one. @param {string} browser  its path (../local-browser.mjs)
 */
export const lookLine = (browser) =>
  browser
    ? `When you change what a page looks like, look at the page before you call it done. This browser takes its picture: "${browser}" --headless --window-size=1000,700 --screenshot=<file>.png <url>. Open the picture with your file tool. If you start a server for this, stop it by its process ID, never by name: another may have the same one. Postbox shows the pictures you made and opened under your reply, so the person sees them too.`
    : '';
