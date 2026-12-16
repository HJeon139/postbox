// The tools for temporary agents (#1614, server/children.mjs), as agents read them.

export const AGENT_TOOL_DEFS = [
  {
    name: 'start_agent',
    description:
      'Start a temporary agent for one task. Use it wherever you’d use a subagent, or to split work that can run at once: one call for each part. It works beside you, in its own git worktree made from your folder as it is now, uncommitted changes included, with what you may do. Its result comes to you as a message that wakes you, with the branch its changes are on, so never wait or check: go on, or end your turn. It sees only the task, not this conversation. It leaves when the task is done; for more, start another. Do small work yourself.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'The whole task: what to do, all it needs to know, and what to report.' },
        model: { type: 'string', description: 'Yours when left out.' },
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
