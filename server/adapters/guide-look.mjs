// How an agent looks at a page it changed, in a turn’s facts (guide.mjs, turnFacts), once for its harness’s session.
// lint-allow-file quotes: this is read by models, and straight quotes mark literal values in it.

/**
 * A reminder to look, with a browser that works on the agent’s computer, and who then sees the picture
 * (../opened-pictures.mjs). Nothing without one. @param {string} browser  its path (../local-browser.mjs)
 */
export const lookLine = (browser) =>
  browser
    ? `Whenever you change what a page looks like in this conversation, look at the page before you call it done. This browser takes its picture: "${browser}" --headless --window-size=1000,700 --screenshot=<file>.png <url>. Open the picture with your file tool. If you start a server for this, stop it by its process ID, never by name: another may have the same one. From now on, Postbox puts the pictures you make and open under your reply, where the person and the agents you @mention see them.`
    : '';

/** The prompt, which goes to the harness now: with the line in it, its agent knows. @param {any} ctx @param {string} prompt */
export function noteLookLine(ctx, prompt) {
  if (ctx.browser && prompt.includes(lookLine(ctx.browser))) ctx.picturesTold?.();
  return prompt;
}
