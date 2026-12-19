-- ============================================================
-- 070: Account trial + plan status (Replika v2, RF01 / RF13)
--
-- Every new account starts on a 14-day trial. Billing state lives
-- on the account row so every member sees the same status:
--
--   plan_status     trialing | active | past_due | canceled
--   trial_ends_at   end of the free trial (created_at + 14 days)
--   past_due_since  first failed charge; the app turns the account
--                   read-only 7 days after this (see
--                   src/lib/billing/access.ts)
--
-- Only the backend (service_role, e.g. the billing webhook) and
-- SECURITY DEFINER functions may change these columns: an admin
-- using the browser client must not be able to extend their own
-- trial. Same guard pattern as 034 / 047.
-- ============================================================

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS plan_status TEXT NOT NULL DEFAULT 'trialing',
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days'),
  ADD COLUMN IF NOT EXISTS past_due_since TIMESTAMPTZ;

ALTER TABLE public.accounts
  DROP CONSTRAINT IF EXISTS accounts_plan_status_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_plan_status_check
  CHECK (plan_status IN ('trialing', 'active', 'past_due', 'canceled'));

-- Trials count from account creation, not from when this migration
-- ran, so accounts created before it get a consistent end date.
UPDATE public.accounts
   SET trial_ends_at = created_at + INTERVAL '14 days'
 WHERE plan_status = 'trialing';

CREATE OR REPLACE FUNCTION public.enforce_account_billing_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (NEW.plan_status IS DISTINCT FROM OLD.plan_status
      OR NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at
      OR NEW.past_due_since IS DISTINCT FROM OLD.past_due_since)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'plan_status, trial_ends_at and past_due_since are managed by billing'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_account_billing_columns() OWNER TO postgres;

DROP TRIGGER IF EXISTS enforce_account_billing_columns ON public.accounts;
CREATE TRIGGER enforce_account_billing_columns
  BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_account_billing_columns();
