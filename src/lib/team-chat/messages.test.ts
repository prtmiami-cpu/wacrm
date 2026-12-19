import { describe, expect, it } from 'vitest';
import {
  TEAM_MESSAGE_MAX_LENGTH,
  canDeleteTeamMessage,
  removeTeamMessage,
  upsertTeamMessage,
  validateTeamMessage,
  type TeamMessage,
} from './messages';

const msg = (id: string, created_at: string, account_id = 'acc-a'): TeamMessage => ({
  id,
  account_id,
  author_id: 'u1',
  body: id,
  created_at,
});

describe('validateTeamMessage', () => {
  it('trims and accepts a normal message', () => {
    expect(validateTeamMessage('  oi equipe  ')).toEqual({ ok: true, body: 'oi equipe' });
  });
  it('rejects blank drafts', () => {
    expect(validateTeamMessage('   \n ')).toEqual({ ok: false, reason: 'empty' });
  });
  it('rejects messages over the DB limit', () => {
    expect(validateTeamMessage('a'.repeat(TEAM_MESSAGE_MAX_LENGTH))).toMatchObject({ ok: true });
    expect(validateTeamMessage('a'.repeat(TEAM_MESSAGE_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: 'too_long',
    });
  });
});

describe('upsertTeamMessage', () => {
  it('keeps messages oldest-first', () => {
    let list: TeamMessage[] = [];
    list = upsertTeamMessage(list, msg('b', '2026-12-19T10:00:02Z'), 'acc-a');
    list = upsertTeamMessage(list, msg('a', '2026-12-19T10:00:01Z'), 'acc-a');
    expect(list.map((m) => m.id)).toEqual(['a', 'b']);
  });
  it('does not duplicate the realtime echo of my own message', () => {
    const m = msg('a', '2026-12-19T10:00:01Z');
    const list = upsertTeamMessage(upsertTeamMessage([], m, 'acc-a'), m, 'acc-a');
    expect(list).toHaveLength(1);
  });
  it('drops a row from another account (RF03)', () => {
    const list = upsertTeamMessage([], msg('x', '2026-12-19T10:00:01Z', 'acc-b'), 'acc-a');
    expect(list).toEqual([]);
  });
  it('caps the list to the newest rows', () => {
    let list: TeamMessage[] = [];
    for (let i = 0; i < 5; i++) {
      list = upsertTeamMessage(list, msg(`m${i}`, `2026-12-19T10:00:0${i}Z`), 'acc-a', 3);
    }
    expect(list.map((m) => m.id)).toEqual(['m2', 'm3', 'm4']);
  });
});

describe('removeTeamMessage', () => {
  it('removes by id and ignores a missing id', () => {
    const list = [msg('a', '1'), msg('b', '2')];
    expect(removeTeamMessage(list, 'a').map((m) => m.id)).toEqual(['b']);
    expect(removeTeamMessage(list, undefined)).toBe(list);
  });
});

describe('canDeleteTeamMessage', () => {
  const m = { author_id: 'u1' };
  it('lets the author delete', () => expect(canDeleteTeamMessage(m, 'u1', 'agent')).toBe(true));
  it('lets admins and owners delete anyone', () => {
    expect(canDeleteTeamMessage(m, 'u2', 'admin')).toBe(true);
    expect(canDeleteTeamMessage(m, 'u2', 'owner')).toBe(true);
  });
  it('refuses other agents and viewers', () => {
    expect(canDeleteTeamMessage(m, 'u2', 'agent')).toBe(false);
    expect(canDeleteTeamMessage(m, 'u2', 'viewer')).toBe(false);
    expect(canDeleteTeamMessage(m, null, 'owner')).toBe(false);
  });
});
