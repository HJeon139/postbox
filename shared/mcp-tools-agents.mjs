// The tools for temporary agents (#1614, server/children.mjs), as agents read them.

export const AGENT_TOOL_DEFS = [
  {
    name: 'start_agent',
    description:
      'Start a temporary agent for one task. Use it, not a subagent, for work over a minute, one for each part. It works in its own git worktree of your folder as it is now, with what you may do, and sees only the task. Its result is a message that wakes you and names the branch its changes are on, so don’t wait or check: go on, or end your turn.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'All it needs to know, and what to report.' },
        message: { type: 'string', description: 'Id of one waiting for you, to answer it.' },
        agent: { type: 'string', description: 'A room agent, or you: a copy with its instructions.' },
        here: { type: 'boolean', description: 'In your folder itself: only to run something and report.' },
        harness: {
          type: 'string',
          enum: ['claude-code', 'codex', 'kiro-cli', 'antigravity-cli'],
          description: 'Yours when left out.',
        },
        model: {
          type: 'string',
          description: 'small only to run or find something, not to work it out. Left out: yours, or another harness’s own.',
        },
      },
      required: ['task'],
    },
  },
  {
    name: 'stop_agent',
    description: 'End an agent you started before it’s done.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Such as brisk-otter.' } }, required: ['name'] },
  },
];
