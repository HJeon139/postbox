// What one run of code emits is one line of the log (server/store.mjs). A run goes from its first emit until it ends or
// awaits. The writer starts only then, and writes neighbors of one run as one line, in the form a commit of several
// events has (shared/log-lines.mjs), so a message and the entry that wakes its reader are both in the log or neither is.
// When each emit was written as it came, a kill between the two kept the message, and its reader never heard it.
//
// What parts a run: a commit in the middle of it, which is a line of its own, and LINE_FULL.

/** A run’s line takes no more events past this many characters, so a start that settles a long history doesn’t make one line of it all. */
const LINE_FULL = 8 * 1024 * 1024;

/** The mark of the run of code emitting now, whose end starts the writer. @param {import('./store.mjs').Store} store @returns {object} */
export function sameRun(store) {
  if (!store.emitting) {
    store.emitting = {};
    queueMicrotask(() => {
      store.emitting = null;
      store.pump();
    });
  }
  return store.emitting;
}

/** The log’s lines as text: neighbors of one run are one. */
export class RunLines {
  /** @type {{ run: object | undefined, events: string[], size: number }[]} */
  lines = [];

  /** @param {string} event  as JSON @param {object | undefined} run  its mark */
  add(event, run) {
    const last = this.lines.at(-1);
    if (!last || !run || last.run !== run || last.size > LINE_FULL) this.lines.push({ run, events: [event], size: event.length });
    else {
      last.events.push(event);
      last.size += event.length;
    }
  }

  text() {
    return this.lines.map(({ events }) => (events.length === 1 ? `${events[0]}\n` : `[${events.join(',')}]\n`)).join('');
  }
}
