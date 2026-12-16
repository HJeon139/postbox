// How Antigravity’s hook (agy-hook.mjs) asks the person: on this computer by Postbox’s /mcp (mcpPost), and on a host
// (#2315), where that isn’t, through the turn’s shim (shim.mjs), run for this one question (askShim). So a prompt there has
// what any backend’s has: the turn’s token, a reconnect when the daemon restarts, an answer only this shim gets, and a
// denial at the host’s permissionWaitMax.

import { spawn as nodeSpawn } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { createInterface } from 'node:readline';
import { CARD_WAIT_MS } from '../../../shared/postbox-server.mjs';
import { PROGRAMS } from './paths.mjs';

/** Outlasts Postbox’s card wait (CARD_WAIT_MS) so an unanswered card expires to deny before agy times the hook out. */
export const HOOK_TIMEOUT_S = Math.ceil(CARD_WAIT_MS / 1000) + 60;

/**
 * Posts JSON to Postbox’s local /mcp endpoint over node:http instead of global fetch, avoiding undici’s 300-second
 * headersTimeout while waiting up to CARD_WAIT_MS for the person to answer a permission card.
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, string>, body?: string, timeoutMs?: number, requestImpl?: typeof httpRequest }} [opts]
 */
export function mcpPost(url, { method = 'POST', headers = {}, body = '', timeoutMs = HOOK_TIMEOUT_S * 1000, requestImpl = httpRequest } = {}) {
  return new Promise((resolve, reject) => {
    const req = requestImpl(url, { method, headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) }, timeout: timeoutMs }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        raw += c;
      });
      res.on('end', () => {
        const status = res.statusCode ?? 0;
        resolve({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(raw) });
      });
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Permission request timed out.')));
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * Sends one JSON-RPC request to the turn’s shim, and resolves with its answer as agy-hook.mjs’s mcpPost does. Rejects
 * when the shim ends without one, which the hook answers with a denial.
 * @param {string} turn  the host turn, from the hook’s environment @param {string} body  the request, as JSON
 * @param {{ spawnImpl?: typeof nodeSpawn }} [o]
 */
export function askShim(turn, body, { spawnImpl = nodeSpawn } = {}) {
  const { id } = JSON.parse(body);
  return new Promise((resolve, reject) => {
    const child = spawnImpl(process.execPath, [PROGRAMS.shim, turn], { stdio: ['pipe', 'pipe', 'ignore'] });
    child.on('error', reject);
    child.on('close', () => reject(new Error('Postbox’s shim on this host ended before the person answered.')));
    child.stdin.on('error', () => {}); // a shim that ended first: its close says so
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const rpc = JSON.parse(line);
        if (rpc.id !== id) return;
        resolve({ ok: true, status: 200, json: async () => rpc });
      } catch (e) {
        // Thrown out of here it would end the hook with no answer, which agy takes as allowed.
        reject(new Error(`Postbox’s shim on this host sent a line that isn’t JSON: ${e.message}`));
      }
      child.stdin.end();
    });
    child.stdin.write(`${body}\n`);
  });
}
