// A turn ending, a commit or a restore changes where files stand.
export function workChangesGit({ type, data }, threadId) {
  if (data?.convId !== threadId) return false;
  if (type === 'work.patch') return Boolean(data.patch.status || data.patch.restored);
  return type === 'work.add' && ['commit', 'push', 'restore'].includes(data.entry.kind);
}
