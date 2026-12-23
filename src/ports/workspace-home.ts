export function workspaceHome(threadId: string, bot?: { id: string; isolated?: boolean } | null) {
  return bot?.isolated ? { id: bot.id, inbox: `bots/${bot.id}/` } : { id: threadId, inbox: '' };
}
