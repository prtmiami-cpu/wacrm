-- ============================================================
-- 073: AI conversation summary (Replika v2, fase 4)
--
-- conversations.ai_summary keeps the latest summary so the whole team
-- sees it without paying for it again. ai_usage_log learns the new
-- 'summary' mode so the spend shows up next to draft / auto_reply.
-- ============================================================

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS ai_summary TEXT,
  ADD COLUMN IF NOT EXISTS ai_summary_at TIMESTAMPTZ;

ALTER TABLE public.conversations DROP CONSTRAINT IF EXISTS conversations_ai_summary_length;
ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_ai_summary_length
  CHECK (ai_summary IS NULL OR char_length(ai_summary) <= 4000);

ALTER TABLE public.ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE public.ai_usage_log
  ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'summary'));
