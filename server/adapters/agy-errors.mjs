// Why an Antigravity turn failed, in words the person reads: when its quota resets, and its exit code’s reason.

import { cleanTail } from '../../shared/text-parts.mjs';
import { exitHow } from './exit-how.mjs';

/**
 * When a quota resets, from agy’s “Resets in 155h28m23s” (#396, as the “Agent research” room recorded it), or null.
 * @param {unknown} error @param {number} now
 */
export function resetIn(error, now) {
  const m = /Resets in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/.exec(String(error ?? ''));
  if (!m || !(m[1] || m[2] || m[3])) return null;
  return now + ((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1000;
}

/**
 * Why a turn failed, from its exit code or signal, when the stream didn’t say. agy logs to a file, so stderr is short.
 * @param {number | null} code @param {string} [stderr] @param {string | null} [signal]
 */
export function exitError(code, stderr = '', signal = null) {
  // Cleaned as a CLI’s words are, and their end, where the newest words are (#1938).
  const why = cleanTail(
    String(stderr)
      .split('\n')
      .filter((l) => l.trim() && !/^warning:/i.test(l))
      .slice(-3)
      .join(' '),
    400,
  );
  if (code === 0) return `Antigravity ended without finishing the turn${why ? `: ${why}` : ''}.`;
  return `Antigravity ${exitHow(code, signal)}${why ? `: ${why}` : ''}.`;
}

/**
 * The quota a turn ran out of, from the line agy writes for programs on stderr, `AGY_ERROR: {…}`, or null. Its result
 * said RESOURCE_EXHAUSTED itself once (#396); agy 1.5.31’s says only ERROR there, and this line has the status.
 * `retryable` isn’t read as a network mark: agy sets it for quota, server errors, high traffic, timeouts and
 * plain-text 502s (including under status UNKNOWN), not network loss alone (#1924).
 * @param {string} stderr @param {number} now @returns {{ until: number | null } | null}
 */
export function quotaIn(stderr, now) {
  for (const [, json] of String(stderr).matchAll(/^AGY_ERROR: (\{.*\})\s*$/gm)) {
    try {
      const e = JSON.parse(json);
      if (e.status === 'RESOURCE_EXHAUSTED') return { until: resetIn(e.short_error, now) };
    } catch {
      // the start of the line can be past what Postbox keeps of stderr
    }
  }
  return null;
}
