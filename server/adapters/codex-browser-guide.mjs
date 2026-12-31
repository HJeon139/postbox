// The Codex turn’s fresh-start prefix and local macOS browser advice (#2038).
import { guideAfterCompaction } from './codex-guide.mjs';
import { createCodexMapper } from './codex-mapper.mjs';
import { FRESH_START_TEXT } from './guide.mjs';

const BROWSER_GUIDE =
  'On macOS, a browser started inside the Codex sandbox can abort at launch. Before starting a local browser, including through Playwright, ask for approval for that exact command with sandbox_permissions set to require_escalated and a short justification. If the request is refused, use CI if this project has browser checks there. Otherwise report that the browser check could not run.';

/**
 * Send the note with the next prompt once per thread and approval mode. Some Codex versions keep a resumed thread’s old
 * developer instructions (#2006). Remember the note after Codex accepts turn/start so a failed start can retry.
 * @param {any} ctx @param {any} message
 * @param {{ id: string, fresh: boolean, platform: NodeJS.Platform, permissions: { sandboxPolicy: { type: string }, approvalsReviewer: string } }} turn
 */
export function codexStartMessage(ctx, message, { id, fresh, platform, permissions }) {
  const { type } = permissions.sandboxPolicy;
  const browserGuide = !ctx.remote && platform === 'darwin' && type !== 'dangerFullAccess' ? JSON.stringify([id, type, permissions.approvalsReviewer]) : null;
  const changed = browserGuide !== (ctx.state.codexBrowserGuide ?? null);
  const facts = changed && browserGuide ? [message.facts, BROWSER_GUIDE].filter(Boolean).join('\n\n') : message.facts;
  const text = fresh ? `[Postbox] ${FRESH_START_TEXT}\n\n${message.text}` : message.text;
  return {
    message: { ...message, text, facts },
    rememberGuide() {
      if (changed) ctx.saveState({ codexBrowserGuide: browserGuide });
    },
  };
}

/** Clear the browser advice after any compaction Codex completed during the turn.
 * @param {any} ctx @param {import('node:readline').Interface} lines
 */
export function codexTurnMapper(ctx, lines) {
  const mapper = createCodexMapper(ctx, { lines });
  let compacted = false;
  return {
    push(msg) {
      if (msg.method === 'item/completed' && msg.params?.item?.type === 'contextCompaction' && !mapper.ofSubagent(msg.params.threadId)) compacted = true;
      return mapper.push(msg);
    },
    background: mapper.background,
    /** @param {() => Promise<{ gone: Promise<unknown> }>} [stop] */
    async close(stop) {
      lines.close();
      try {
        // The start reply and compaction can share a batch. Wait until openAndStart has recorded delivery.
        // Compaction can fold away a guide thread/inject_items added: guideAfterCompaction says what the thread keeps.
        if (compacted) ctx.saveState({ codexBrowserGuide: null, ...guideAfterCompaction(ctx.state) });
      } finally {
        await (await stop?.())?.gone;
      }
    },
  };
}
