// Claude Code’s guide on a start, and the adapter’s replacement of a changed role and instructions on a resume,
// observed at a local fake Messages endpoint (#2147, #2320). It doesn’t pass `--system-prompt-snapshot off`, so a
// resume keeps its first system prompt here and the replacement travels in the turn’s message (#2533).
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { claudeArgs } from '../../server/adapters/claude-code-args.mjs';
import { personaGuideUpdate } from '../../server/adapters/persona-guide.mjs';
import { markedGuide, newMarker, withProbeHome } from './probe-home.mjs';
import { PLACEHOLDER, sandboxEnv } from './sandbox-env.mjs';

/** @param {string} home @param {string} baseUrl @param {NodeJS.ProcessEnv} [from] */
export function claudeProbeEnv(home, baseUrl, from = process.env) {
  const url = new URL(baseUrl);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password) {
    throw new Error('Claude’s fake endpoint must be on 127.0.0.1.');
  }
  return {
    ...sandboxEnv({ home, from }),
    CLAUDE_CONFIG_DIR: join(home, 'claude'),
    ANTHROPIC_BASE_URL: baseUrl,
    ANTHROPIC_API_KEY: PLACEHOLDER,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
  };
}

/** @param {import('node:http').IncomingHttpHeaders} headers */
export const claudeRequestOk = (headers) => headers['x-api-key'] === PLACEHOLDER && !headers.authorization;

/** @param {number|null} code @param {any[]} requests @param {{ guide: string }} step */
export function claudeStepResult(code, requests, step) {
  const delivered = requests.filter((body) => {
    const system = Array.isArray(body?.system) ? body.system : [];
    return system.some((part) => typeof part.text === 'string' && part.text.includes(step.guide));
  }).length;
  return {
    name: 'the turn sends its whole guide',
    ok: code === 0 && requests.length > 0 && delivered === requests.length,
    detail: `exit ${code}, ${delivered} of ${requests.length} requests hold the whole guide`,
  };
}

/** The text of a request’s newest user message: history doesn’t count as this turn’s delivery. @param {any} body */
function turnText(body) {
  const message = (Array.isArray(body?.messages) ? body.messages : []).findLast((/** @type {any} */ m) => m?.role === 'user');
  if (typeof message?.content === 'string') return message.content;
  return (Array.isArray(message?.content) ? message.content : [])
    .map((/** @type {any} */ part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('\n');
}

/**
 * A changed agent’s turn holds the whole replacement, and an unchanged one holds none of it.
 * @param {number|null} code @param {any[]} requests @param {{ update: string, changed: boolean }} step
 */
export function claudeUpdateResult(code, requests, { update, changed }) {
  const held = requests.filter((body) => turnText(body).includes(update)).length;
  return {
    name: changed ? 'a resume sends the changed role and instructions' : 'an unchanged resume sends no replacement',
    ok: code === 0 && update !== '' && requests.length > 0 && held === (changed ? requests.length : 0),
    detail: `exit ${code}, ${held} of ${requests.length} requests hold the replacement in their turn’s message`,
  };
}

/** @returns {Promise<{baseUrl: string, seen: {body: any, authOk: boolean}[], close: () => Promise<void>}>} */
async function fakeMessages() {
  /** @type {{body: any, authOk: boolean}[]} */
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      let parsed = null;
      try {
        parsed = JSON.parse(body);
      } catch {
        /* A malformed request fails the guide check. */
      }
      seen.push({ body: parsed, authOk: claudeRequestOk(req.headers) });
      if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages')) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'msg_probe',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          content: [{ type: 'text', text: 'ok' }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(undefined));
  });
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    seen,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    },
  };
}

/** @param {string} bin @param {string} home @param {Record<string,string>} env @param {string[]} args @param {string} prompt */
function runClaude(bin, home, env, args, prompt) {
  return new Promise((resolve) => {
    const child = spawn(bin, [...args, prompt], { cwd: home, env, stdio: ['ignore', 'ignore', 'ignore'], signal: AbortSignal.timeout(30000) });
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code));
  });
}

/** @param {{bin: string}} opts */
export function claudeCheck({ bin }) {
  return withProbeHome(async ({ home }) => {
    const fake = await fakeMessages();
    try {
      const env = claudeProbeEnv(home, fake.baseUrl);
      const sessionId = randomUUID();
      const persona = { backend: 'claude-code', permissionMode: 'bypass' };
      const guide = markedGuide('claude-code', newMarker('start'));
      const marker = newMarker('resume');
      const changed = { ...persona, description: `Role ${marker}`, instructions: `Instructions ${marker}`, guideRevision: 1 };
      const update = personaGuideUpdate(changed, { claudeSessionId: sessionId }, {});
      /** @param {boolean} resume @param {string} prompt */
      const turn = async (resume, prompt) => {
        const before = fake.seen.length;
        const code = /** @type {number|null} */ (await runClaude(bin, home, env, claudeArgs({ persona, sessionId, resume, guide, server: {} }), prompt));
        return { code, requests: fake.seen.slice(before).map((r) => r.body) };
      };
      const start = await turn(false, 'Reply with ok.');
      const results = [{ ...claudeStepResult(start.code, start.requests, { guide }), name: 'a start sends its guide' }];
      const first = await turn(true, `${update}Reply with ok.`);
      results.push(claudeUpdateResult(first.code, first.requests, { update, changed: true }));
      const settled = personaGuideUpdate(changed, { claudeSessionId: sessionId, claudeGuideRevision: 1 }, {});
      const next = await turn(true, `${settled}Reply with ok.`);
      results.push(claudeUpdateResult(next.code, next.requests, { update, changed: false }));
      results.push({
        name: 'the fake received only the placeholder',
        ok: fake.seen.length > 0 && fake.seen.every((r) => r.authOk),
        detail: `${fake.seen.filter((r) => !r.authOk).length} of ${fake.seen.length} requests had another credential`,
      });
      return results;
    } finally {
      await fake.close();
    }
  });
}
