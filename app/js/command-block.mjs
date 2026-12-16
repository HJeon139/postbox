// A shell command in the transcript: its output, stop action and exit.

import { api } from './client.mjs';
import { h, icon } from './dom.mjs';
import { scrollStop } from './scroll-stop.mjs';
import { ranHere } from './thread-host.mjs';
import { toast } from './ui.mjs';

/**
 * A `!command` you ran (#67): the command line, where it ran, its output as it streams (the last 64 KB, saying when
 * earlier output was cut), Stop while it runs, then the exit code and how long it took. The agents read it on their
 * next turn. @param {import('/shared/stored-types.mjs').CommandItem} it @param {{ threadId: string }} ctx
 */
export function commandBlock(it, ctx) {
  const running = it.status === 'running';
  const secs = it.ms != null ? `${(it.ms / 1000).toFixed(it.ms < 10000 ? 1 : 0)} s` : '';
  const ended =
    it.status === 'done'
      ? [icon('check', 'i-sm'), `Exit 0 · ${secs}`]
      : it.status === 'stopped'
        ? [icon('x', 'i-sm'), it.error ? `Stopped: ${it.error}` : `Stopped by you${secs ? ` · ${secs}` : ''}`]
        : it.error
          ? [icon('warn', 'i-sm'), `Couldn’t run: ${it.error}`]
          : [icon('warn', 'i-sm'), `Exit ${it.exitCode ?? it.signal ?? '?'} · ${secs}`];
  const titleId = `cmd-${it.id}`;
  const { where, text } = ranHere(it, running);
  // A tab stop only while it scrolls (#1964).
  const out = text ? scrollStop(h('pre.md-code.cmd-out', { 'aria-label': `Output of ${it.command}` }, h('code', text))) : null;
  // While it runs, the newest output is in view: the item is drawn again as output arrives.
  if (out && running) requestAnimationFrame(() => out.scrollTo({ top: out.scrollHeight }));
  return h(
    'div.col.block.cmd-block',
    { role: 'group', 'aria-labelledby': titleId, class: it.status === 'failed' ? 'cmd-failed' : '' },
    h('div.block-head', h('code.title.grow.cmd-line', { id: titleId }, `! ${it.command}`), h('span.kind', `Command · ${it.cwd}`)),
    h(
      'div.block-body',
      where,
      it.cut ? h('p.small.dim', 'Earlier output was cut: this is the last 64 KB.') : null,
      it.paused && running ? h('p.small.dim', 'It’s still printing. The end of its output shows here when it finishes.') : null,
      out ?? h('p.small.dim', running ? 'No output yet.' : 'No output.'),
    ),
    h(
      'div.block-foot',
      running
        ? [
            h('span.small', h('span.g.g-running', { 'aria-hidden': 'true' }), ' Running'),
            h(
              'button.btn.sm',
              {
                type: 'button',
                onclick: () => api(`/api/threads/${ctx.threadId}/shell/${it.id}/stop`, {}).catch((e) => toast({ title: 'Couldn’t stop it', text: e.message })),
              },
              'Stop',
            ),
          ]
        : h('span.answered-note.cmd-exit', { role: 'status' }, ...ended),
      h('span.small.dim.grow.cmd-note', 'The agents read this on their next turn.'),
    ),
  );
}
