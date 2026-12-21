// Codex keeps its memories in the Codex home, beside the person’s sign-in, so a persona on Codex would read and write
// the person’s memories, and every other Codex persona’s (#479, split from #208). Each turn’s app-server is started
// with two overrides. As codex-cli 0.179.0 reads them: use_memories=false keeps Codex’s built-in memory out of the
// turn (no memory in its prompt, no memory tools); generate_memories=false records a thread it starts with memory_mode
// “disabled”, and Codex extracts memories only from threads whose stored mode is “enabled”, so the new thread stays
// out of a later run’s memories while its mode stays “disabled”, even if that run has memories on. Checked in a home
// whose config.toml turns memories on: config/read reports both false, a turn answers without the memory the home
// holds (one without these overrides answers with it), and its new thread is recorded “disabled”.
// Not covered by these: a resumed thread keeps its stored mode, so one stored “enabled” (a thread from before #1556,
// when Postbox began setting these) can still be extracted later. And with the memories feature on, a turn that
// starts with input still starts Codex’s memory pipeline, which may extract other eligible threads and consolidate the
// home’s shared memories; `-c features.memories=false` returns before that work, by Codex’s source (not yet run).

/** The -c overrides that keep a turn out of Codex’s memories, for a turn here and on a host. */
export const CODEX_MEMORY_OFF = Object.freeze(['-c', 'memories.use_memories=false', '-c', 'memories.generate_memories=false']);
