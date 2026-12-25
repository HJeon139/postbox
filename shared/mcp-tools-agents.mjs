// The tools for temporary agents (#1614, server/children.mjs), as agents read them.

export const AGENT_TOOL_DEFS = [
  {
    name: 'start_agent',
    description:
      'Start a temporary agent. Use it, not a subagent, for work over a minute. Several parts go in one call as `tasks`: one agent each, one result for all. Each works in a git worktree of your folder as it is now, with your permissions, and sees only its task. Its result wakes you and names its branch: don’t wait or check; go on, or end your turn.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'All it needs to know, and what to report.' },
        tasks: { type: 'array', items: { type: 'string' } },
        message: { type: 'string', description: 'Id of one waiting for you, to answer it.' },
        agent: { type: 'string', description: 'A room agent’s handle, or self: a copy with its instructions.' },
        here: { type: 'boolean', description: 'In your folder: only to run something and report.' },
        stay: {
          type: 'boolean',
          description: 'It stays after its result, for @-mentions, until stop_agent, or a day with no turn. Set it only with a planned further use.',
        },
        thread: { type: 'string', description: 'Where its work lives: main, or a topic thread’s th_ id. Default: here.' },
        computer: { type: 'string', description: 'Where it runs: a host’s name, or Postbox’s computer’s. Default: yours.' },
        harness: {
          type: 'string',
          enum: ['claude-code', 'codex', 'kiro-cli', 'antigravity-cli'],
          description: 'Default: picked by headroom, else yours.',
        },
        model: {
          type: 'string',
          description: 'Default: picked from the task, else yours.',
        },
      },
    },
  },
  {
    name: 'stop_agent',
    description: 'End an agent you started before it’s done.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Such as brisk-otter.' } }, required: ['name'] },
  },
  {
    name: 'ask_advisor',
    description: 'Ask another vendor’s strongest model for advice mid-turn. It has no tools and sees only what you pass. If it fails, go on.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        context: { type: 'string', description: 'Code, findings, options.' },
      },
      required: ['question'],
    },
  },
];
