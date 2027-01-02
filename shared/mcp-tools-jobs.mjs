// The room’s background jobs (#1606), as agents read the tools: any agent lists them, and stops only its own
// (server/room-jobs.mjs). Host code imports this through shared/mcp-tools.mjs, so it imports nothing.

export const JOB_TOOL_DEFS = [
  {
    name: 'read_jobs',
    description: 'Each job this conversation’s agents left running: id, agent, command, turn, start, running (null if Postbox couldn’t list processes).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'stop_job',
    description: 'Stop a job of yours, by its id. Ask the agent whose job it is about another’s.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
];
