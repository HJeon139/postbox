// Whether a save narrows what a running Claude Code process may do (#2156; designs/architecture/background-processes.md,
// “A narrowed grant asks the person first”). The arguments a process starts with (claude-code-args.mjs) carry every
// grant, so the rule reads the arguments rather than listing settings, and a grant added to them later is compared too.
// It reads the grant arguments only, and ignores what describes the process rather than a grant: the session flags,
// the MCP URL with its token, the model and effort, the output flags and the guide.

/** Permission modes, from the one that allows least: ask, accept edits, auto, run everything. */
const MODE_RANK = Object.freeze({ manual: 0, acceptEdits: 1, auto: 2, bypassPermissions: 3 });

/** Flags whose values run on to the next flag. */
const LISTS = new Set(['--allowedTools', '--disallowedTools']);

/** Each value after `flag`, wherever it appears; for a list flag, every value up to the next flag. @param {string[]} args @param {string} flag */
function valuesOf(args, flag) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== flag) continue;
    if (!LISTS.has(flag)) {
      if (i + 1 < args.length) out.push(args[i + 1]);
      continue;
    }
    for (let j = i + 1; j < args.length && !args[j].startsWith('--'); j++) out.push(args[j]);
  }
  return out;
}

/** A flag’s JSON value, or `{}`. @param {string[]} args @param {string} flag */
function jsonOf(args, flag) {
  const [raw] = valuesOf(args, flag);
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * The grant a process’s arguments carry, as sets, so two can be compared entry by entry.
 * @param {string[]} args
 */
export function grantOf(args) {
  const settings = jsonOf(args, '--settings');
  const permissions = settings.permissions ?? {};
  const list = (/** @type {unknown} */ v) => new Set(Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))) : []);
  return {
    allowed: new Set(valuesOf(args, '--allowedTools')),
    disallowed: new Set(valuesOf(args, '--disallowedTools')),
    addDirs: new Set(valuesOf(args, '--add-dir')),
    plugins: new Set(valuesOf(args, '--plugin-dir')),
    sources: new Set(valuesOf(args, '--setting-sources').flatMap((s) => s.split(','))),
    mcpServers: new Set(Object.keys(jsonOf(args, '--mcp-config').mcpServers ?? {})),
    strict: args.includes('--strict-mcp-config'),
    mode: valuesOf(args, '--permission-mode')[0] ?? 'manual',
    noPrompts: valuesOf(args, '--permission-prompts')[0] === 'none',
    allow: list(permissions.allow),
    ask: list(permissions.ask),
    deny: list(permissions.deny),
    deniedServers: list(settings.deniedMcpServers),
    skillsOff: new Set(Object.keys(settings.skillOverrides ?? {})),
    hooksOff: settings.disableAllHooks === true,
    claudeAiOff: settings.disableClaudeAiConnectors === true,
  };
}

/** Whether `b` lacks an entry `a` has. @param {Set<string>} a @param {Set<string>} b */
const lacks = (a, b) => [...a].some((x) => !b.has(x));

/**
 * Whether a process started with `next` may do less than one started with `now`: an allowance left out (an allowed
 * tool or allow rule, a folder, an MCP server, a plugin, a setting source), a denial or an ask added (a disallowed tool,
 * a deny or ask rule, a server or skill turned off, hooks turned off, what claude.ai adds left out), `--strict-mcp-config` added, prompts refused, or a
 * permission mode that allows less. A change that only widens, or changes no grant, narrows nothing.
 * @param {string[]} now @param {string[]} next
 */
export function narrows(now, next) {
  const a = grantOf(now);
  const b = grantOf(next);
  if (lacks(a.allowed, b.allowed) || lacks(a.allow, b.allow) || lacks(a.addDirs, b.addDirs)) return true;
  if (lacks(a.mcpServers, b.mcpServers) || lacks(a.plugins, b.plugins) || lacks(a.sources, b.sources)) return true;
  if (lacks(b.disallowed, a.disallowed) || lacks(b.ask, a.ask) || lacks(b.deny, a.deny)) return true;
  if (lacks(b.deniedServers, a.deniedServers) || lacks(b.skillsOff, a.skillsOff)) return true;
  if ((!a.claudeAiOff && b.claudeAiOff) || (!a.strict && b.strict) || (!a.hooksOff && b.hooksOff) || (!a.noPrompts && b.noPrompts)) return true;
  return (MODE_RANK[/** @type {keyof typeof MODE_RANK} */ (b.mode)] ?? 0) < (MODE_RANK[/** @type {keyof typeof MODE_RANK} */ (a.mode)] ?? 0);
}
