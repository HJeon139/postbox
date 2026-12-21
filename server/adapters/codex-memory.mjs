// Codex keeps its memories in the Codex home, beside the person’s sign-in, so a persona on Codex would read and write
// the person’s memories, and every other Codex persona’s (#479, split from #208). Each turn’s app-server is started
// with three overrides. Two, as codex-cli 0.179.0 reads them: use_memories=false keeps Codex’s built-in memory out of the
// turn (no memory in its prompt, no memory tools); generate_memories=false records a thread it starts with memory_mode
// “disabled”, and Codex extracts memories only from threads whose stored mode is “enabled”, so the new thread stays
// out of a later run’s memories while its mode stays “disabled”, even if that run has memories on. Checked in a home
// whose config.toml turns memories on: config/read reports both false, a turn answers without the memory the home
// holds (one without these overrides answers with it), and its new thread is recorded “disabled”.
// Not covered by these: a resumed thread keeps its stored mode, so one stored “enabled” (a thread from before #1556,
// when Postbox began setting these) can still be extracted later. And with the memories feature on, these two alone
// don’t stop Codex’s memory pipeline (#2557): run on codex-cli 0.179.0 in a home with memories on, a turn with only
// them still set it off, so extraction of another eligible thread finished, consolidation started, and files were
// written to memories_v2/. With `-c features.memories=false` as well, config/read reports the feature off, no
// extraction or consolidation job ran in the 25 seconds after the turn, and nothing was written; the turn completed
// and its thread was still recorded “disabled”. So every launch carries all three.

/** The -c overrides that keep a turn out of Codex’s memories and their pipeline, for a turn here and on a host. */
export const CODEX_MEMORY_OFF = Object.freeze(['-c', 'memories.use_memories=false', '-c', 'memories.generate_memories=false', '-c', 'features.memories=false']);
