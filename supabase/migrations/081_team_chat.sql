-- ============================================================
-- 081: Internal team chat (Replika v2 — phase 5)
--
-- One shared room per account. Every member (viewer included) can
-- read and post; a message is always posted as the caller; authors
-- delete their own messages and admins can delete any. Messages are
-- never edited. Account isolation (RF03) comes from
-- is_account_member (017).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.team_messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  author_id  UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS team_messages_account_created_idx
  ON public.team_messages (account_id, created_at DESC);

-- Realtime DELETE payloads need account_id to be filtered per account.
ALTER TABLE public.team_messages REPLICA IDENTITY FULL;

ALTER TABLE public.team_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS team_messages_select ON public.team_messages;
CREATE POLICY team_messages_select ON public.team_messages
  FOR SELECT USING (is_account_member(account_id));

DROP POLICY IF EXISTS team_messages_insert ON public.team_messages;
CREATE POLICY team_messages_insert ON public.team_messages
  FOR INSERT WITH CHECK (
    author_id = auth.uid() AND is_account_member(account_id)
  );

DROP POLICY IF EXISTS team_messages_delete ON public.team_messages;
CREATE POLICY team_messages_delete ON public.team_messages
  FOR DELETE USING (
    (author_id = auth.uid() AND is_account_member(account_id))
    OR is_account_member(account_id, 'admin')
  );

-- No UPDATE policy: messages are immutable.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'team_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.team_messages;
  END IF;
END $$;
