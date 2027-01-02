// Stored records can be partial when a patch arrives before the record it belongs to (#2091).

/**
 * @typedef {object} Step
 * @property {string} [id]
 * @property {string} [label]
 * @property {string} [kind]
 * @property {string} [state]
 * @property {string} [parent]
 * @property {string} [who]
 * @property {string} [detail]
 * @property {string} [input]
 * @property {string} [output]
 * @property {string} [diff]
 * @property {string} [part]
 * @property {number} [at]
 * @property {number} [ms]
 * @property {number} [added]
 * @property {number} [deleted]
 * @property {boolean} [job]
 */
/**
 * A stored transcript item. A patch can leave the fields of its kind absent until the rest arrives.
 * @typedef {object} Item
 * @property {string} id
 * @property {string} [kind]
 * @property {string} [sessionId]
 * @property {string} [turnId]
 * @property {string} [workTurn]
 * @property {string} [fromTurnId]
 * @property {string} [personId]
 * @property {string} [itemId]
 * @property {string} [sideThreadId]
 * @property {string} [status]
 * @property {string} [stopReason]
 * @property {number} [stoppedAt]
 * @property {string} [text]
 * @property {{ id?: string, type?: string, format?: string, appId?: string, outcome?: string } | null} [block]
 * @property {unknown[]} [attachments]
 * @property {boolean} [removed]
 * @property {boolean} [dismissed]
 * @property {boolean} [toAll]
 * @property {string | string[]} [to]
 * @property {string[]} [removedFor]
 * @property {string[]} [wentBack]
 * @property {unknown} [work]
 * @property {string} [note]
 * @property {string} [reason]
 * @property {string} [label]
 * @property {string} [tool]
 * @property {string} [why]
 * @property {string} [notOn]
 * @property {{ state?: string, hostId?: string } | null} [remote]
 * @property {{ by: string, at: number }} [processStopped]
 * @property {string} [error]
 * @property {{ authors?: string, year?: string | number | null, title?: string, url?: string | null, note?: string }[]} [sources]
 * @property {boolean} [valid]
 * @property {{ at?: number, action?: string, values?: Record<string, unknown> } | null} [answer]
 * @property {boolean} [answered]
 * @property {{ at?: number, by?: string, handle?: string, reason?: string } | null} [closed]
 * @property {number} [revision]
 * @property {number} [updatedAt]
 * @property {Record<string, { startedAt?: number }>} [stepTimes]
 * @property {string} [quote]
 * @property {string} [question]
 * @property {string} [fromThreadId]
 * @property {string} [fromTitle]
 * @property {string} [topicId]
 * @property {number} [replies]
 * @property {number} [lastReplyAt]
 * @property {number} [sharedAt]
 * @property {boolean} [deletedAgent]
 * @property {number} [ms]
 * @property {number | null} [exitCode]
 * @property {string | null} [signal]
 * @property {string} [command]
 * @property {string} [cwd]
 * @property {boolean} [cut]
 * @property {boolean} [paused]
 * @property {import('./held-words.mjs').Held | null} [held]
 * @property {{ emoji: string, at: number, by?: string, handle?: string }[]} [reactions]
 * @property {boolean | string} [summary]
 * @property {boolean} [agent]
 * @property {string} [handle]
 * @property {number} [at]
 * @property {string} [via]
 * @property {{ by?: string, reply?: boolean, in?: string, scheduled?: boolean }} [woke]
 * @property {{ steps?: Step[] } | null} [activity]
 */
/** A known item kind; its fields stay optional because a patch can precede the rest. @template {string} K @typedef {Pick<Item, 'id' | 'sessionId' | 'at' | 'status' | 'text'> & { kind: K }} ItemOfKind */
/** @typedef {ItemOfKind<'user'> & Pick<Item, 'attachments' | 'personId' | 'removed' | 'toAll' | 'removedFor'> & { to?: string[] }} UserItem */
/** @typedef {ItemOfKind<'voice'> & Pick<Item, 'quote'> & { standIn?: boolean }} VoiceItem */
/** @typedef {ItemOfKind<'agent'> & Pick<Item, 'activity' | 'attachments' | 'turnId' | 'fromTurnId' | 'handle' | 'sources' | 'work' | 'remote' | 'held' | 'processStopped' | 'stoppedAt' | 'stopReason' | 'woke' | 'wentBack' | 'note' | 'error' | 'toAll' | 'removedFor'> & { to?: string[] }} AgentItem */
/** @typedef {ItemOfKind<'block'> & Pick<Item, 'block' | 'valid' | 'turnId' | 'handle' | 'work'>} BlockItem */
/** @typedef {ItemOfKind<'command'> & Pick<Item, 'command' | 'cwd' | 'ms' | 'exitCode' | 'signal' | 'cut' | 'paused' | 'error' | 'notOn'>} CommandItem */
/** @typedef {ItemOfKind<'viewask'> & Pick<Item, 'handle' | 'reason'>} ViewAskItem */
/** @typedef {ItemOfKind<'toolask'> & Pick<Item, 'handle' | 'label' | 'tool' | 'why'>} ToolAskItem */
/** @typedef {ItemOfKind<'shared'> & Pick<Item, 'fromThreadId' | 'fromTitle' | 'summary' | 'agent' | 'handle' | 'toAll' | 'removedFor'> & { to?: string[] }} SharedItem */
/** @typedef {ItemOfKind<'allowedcall'> & Pick<Item, 'handle' | 'tool' | 'quote'> & { detail?: string, how?: string, approved?: string, push?: { sha?: string, branch?: string, url?: string, error?: string } | null }} AllowedCallItem */
/** @typedef {ItemOfKind<'denial'> & Pick<Item, 'handle' | 'tool' | 'reason' | 'remote'> & { who?: string, summary?: string, detail?: string, reasonType?: string, rules?: { once?: string, always?: string, alwaysWords?: string, why?: string } | null }} DenialItem */
/** @typedef {ItemOfKind<'sidelink'> & { from?: string, to?: string, sideThreadId?: string, count?: number }} SideLinkItem */
/** @typedef {ItemOfKind<'system'> & Pick<Item, 'handle'> & { variant?: string, folder?: string, from?: string, to?: string, scheduled?: boolean, joined?: boolean, summary?: string, n?: number, kept?: number, total?: number, wakes?: number }} SystemItem */
/** @typedef {ItemOfKind<'hop'> & { from?: string, to?: string, join?: boolean, reason?: string, closedWhy?: string, held?: { from?: string, to?: string }[] | null }} HopItem */
/** @typedef {ItemOfKind<'moved'> & Pick<Item, 'itemId' | 'work'> & { title?: string, what?: string, v?: number }} MovedItem */
/** @typedef {ItemOfKind<'proposal'> & Pick<Item, 'handle'> & { proposal?: { handle?: string, description?: string, instructions?: string, tools?: string[], model?: string, backend?: string } | null, extraTools?: string[] }} ProposalItem */
/** @typedef {{ server?: string, target?: { what?: string, name?: string } | null }} PermissionPlace */
/** @typedef {ItemOfKind<'permission'> & Pick<Item, 'handle' | 'reason' | 'tool'> & { who?: string, summary?: string, detail?: string, input?: Record<string, unknown> | null, lateAnswer?: boolean, noAnswer?: boolean, waitedMs?: number, outside?: boolean, edited?: string, draft?: { field?: string, text?: string } | null, always?: { lines?: { rule?: string, text?: string }[] } | null, where?: (PermissionPlace & { also?: PermissionPlace[] }) | null }} PermissionItem */
/**
 * @typedef {object} Session
 * @property {string} id
 * @property {string} [personaId]
 * @property {string} [threadId]
 * @property {string} [handle]
 * @property {string} [backend]
 * @property {string} [state]
 * @property {boolean} [archived]
 * @property {string} [lastTurnId]
 * @property {{ threadId?: string } | null} [sideTurn]
 * @property {{ hostId?: string, state?: string, resume?: unknown } | null} [remoteTurn]
 * @property {number} [unread]
 * @property {number} [startedAt]
 * @property {number | null} [finishedAt]
 * @property {number} [asksAt]  its count of compactions when it was last given the person’s messages whole (server/standing-ask.mjs)
 * @property {number} [workedAt]  when a turn of the agent last ended well: it isn’t failed for a reply before it (server/worked-past.mjs)
 */

/**
 * @typedef {object} Thread
 * @property {string} id
 * @property {string} [projectId]
 * @property {string} [title]
 * @property {string} [kind]
 * @property {string | null} [parentId]
 * @property {string[]} [members]
 * @property {number} [createdAt]
 * @property {number} [unread]
 */

/**
 * @typedef {object} Persona
 * @property {string} id
 * @property {string} [handle]
 * @property {string} [description]
 * @property {string} [instructions]
 * @property {string} [model]
 * @property {string} [backend]
 * @property {string[]} [tools]
 * @property {boolean} [retired]
 * @property {number} [createdAt]
 */
/**
 * The store creates its maps even when they are empty. Individual records can still be partial after a patch.
 * @typedef {Omit<ReturnType<typeof import('./state.mjs').emptyState>, 'items' | 'sessions' | 'threads' | 'personas'> & {
 *   items: Record<string, Item[]>, sessions: Record<string, Session>, threads: Record<string, Thread>, personas: Record<string, Persona>
 * }} State
 */
export {};
