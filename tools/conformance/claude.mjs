// Claude Code’s guide on a start and resume, observed at a local fake Messages endpoint (#2147).
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { claudeArgs } from '../../server/adapters/claude-code-args.mjs';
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

/** @param {number|null} code @param {any[]} requests @param {{ guide: string, marker: string }} step */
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

/** @param {string} bin @param {string} home @param {Record<string,string>} env @param {string[]} args */
function runClaude(bin, home, env, args) {
  return new Promise((resolve) => {
    const child = spawn(bin, [...args, 'Reply with ok.'], { cwd: home, env, stdio: ['ignore', 'ignore', 'ignore'], signal: AbortSignal.timeout(30000) });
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
      const results = [];
      for (const resume of [false, true]) {
        const marker = newMarker(resume ? 'resume' : 'start');
        const guide = markedGuide('claude-code', marker);
        const args = claudeArgs({ persona, sessionId, resume, guide, server: {} });
        const before = fake.seen.length;
        const code = /** @type {number|null} */ (await runClaude(bin, home, env, args));
        const result = claudeStepResult(
          code,
          fake.seen.slice(before).map((r) => r.body),
          { marker, guide },
        );
        results.push({ ...result, name: resume ? 'a resume sends its guide' : 'a start sends its guide' });
      }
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
