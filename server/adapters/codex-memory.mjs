// Codex keeps its memories in the Codex home, beside the person’s sign-in, so every Codex launch turns them off with
// all three overrides: the first two alone don’t stop Codex’s memory pipeline (#479, #2557;
// designs/backends.md, “Codex’s own memories are off”).

/** The -c overrides that keep a turn out of Codex’s memories and their pipeline, for a turn here and on a host. */
export const CODEX_MEMORY_OFF = Object.freeze(['-c', 'memories.use_memories=false', '-c', 'memories.generate_memories=false', '-c', 'features.memories=false']);
