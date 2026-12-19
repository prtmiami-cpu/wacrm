// Pure helpers for the internal team chat (migration 081).

export const TEAM_MESSAGE_MAX_LENGTH = 4000;
export const TEAM_CHAT_PAGE_SIZE = 200;

export interface TeamMessage {
  id: string;
  account_id: string;
  author_id: string;
  body: string;
  created_at: string;
}

export type ValidatedBody =
  | { ok: true; body: string }
  | { ok: false; reason: 'empty' | 'too_long' };

/** Trims the draft and checks the same bounds as the DB constraint. */
export function validateTeamMessage(draft: string): ValidatedBody {
  const body = draft.trim();
  if (!body) return { ok: false, reason: 'empty' };
  if (body.length > TEAM_MESSAGE_MAX_LENGTH) return { ok: false, reason: 'too_long' };
  return { ok: true, body };
}

function byCreatedAt(a: TeamMessage, b: TeamMessage): number {
  return a.created_at === b.created_at
    ? a.id.localeCompare(b.id)
    : a.created_at < b.created_at
      ? -1
      : 1;
}

/**
 * Adds or replaces a message (realtime INSERT or the sender's own
 * echo), keeping the list oldest-first, without duplicates, and
 * capped at `limit` newest rows. Rows of another account are dropped
 * as a second line of defence behind RLS.
 */
export function upsertTeamMessage(
  list: TeamMessage[],
  row: TeamMessage,
  accountId: string,
  limit: number = TEAM_CHAT_PAGE_SIZE,
): TeamMessage[] {
  if (row.account_id !== accountId) return list;
  const next = list.filter((m) => m.id !== row.id);
  next.push(row);
  next.sort(byCreatedAt);
  return next.length > limit ? next.slice(next.length - limit) : next;
}

export function removeTeamMessage(list: TeamMessage[], id: string | undefined): TeamMessage[] {
  if (!id) return list;
  return list.filter((m) => m.id !== id);
}

/** Authors may delete their own messages; admins and owners any. */
export function canDeleteTeamMessage(
  message: Pick<TeamMessage, 'author_id'>,
  userId: string | null,
  role: string | null,
): boolean {
  if (!userId) return false;
  return message.author_id === userId || role === 'owner' || role === 'admin';
}
