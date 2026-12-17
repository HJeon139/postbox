// The tools for temporary agents (#1614, server/children.mjs), as agents read them.

export const AGENT_TOOL_DEFS = [
  {
    name: 'start_agent',
    description:
      'Start a temporary agent for one task: in place of a subagent, or one for each part of work that can run at once. It works in its own git worktree of your folder as it is now, with what you may do, and sees only the task. Its result is a message that wakes you and names the branch its changes are on, so don’t wait or check: go on, or end your turn.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'All it needs to know and do, and what to report.' },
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
    description: 'End an agent you started with start_agent before it’s done.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Its name, such as brisk-otter.' } }, required: ['name'] },
  },
];
