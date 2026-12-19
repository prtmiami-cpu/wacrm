-- ============================================================
-- 080: SaaS billing with Asaas (Replika v2, RF13 — phase 5)
--
-- Builds on 070 (plan_status / trial_ends_at / past_due_since).
--
--   accounts.plan_id                'essencial' | 'profissional'
--   accounts.billing_method         'PIX' | 'CREDIT_CARD'
--   accounts.asaas_customer_id      Asaas customer (cus_...)
--   accounts.asaas_subscription_id  current Asaas subscription (sub_...)
--
--   billing_events                  every webhook delivery, keyed by
--                                   the Asaas event id, so a retried
--                                   delivery is applied only once
--
-- The new columns join the 070 guard: only the backend (service
-- role) may write them, never an admin through the browser client.
-- ============================================================

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS plan_id TEXT,
  ADD COLUMN IF NOT EXISTS billing_method TEXT,
  ADD COLUMN IF NOT EXISTS asaas_customer_id TEXT,
  ADD COLUMN IF NOT EXISTS asaas_subscription_id TEXT;

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_plan_id_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_plan_id_check
  CHECK (plan_id IS NULL OR plan_id IN ('essencial', 'profissional'));

ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_billing_method_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_billing_method_check
  CHECK (billing_method IS NULL OR billing_method IN ('PIX', 'CREDIT_CARD'));

CREATE UNIQUE INDEX IF NOT EXISTS accounts_asaas_customer_id_key
  ON public.accounts (asaas_customer_id) WHERE asaas_customer_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS accounts_asaas_subscription_id_key
  ON public.accounts (asaas_subscription_id) WHERE asaas_subscription_id IS NOT NULL;

-- Same function as 070, now covering the 080 columns too.
CREATE OR REPLACE FUNCTION public.enforce_account_billing_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (NEW.plan_status IS DISTINCT FROM OLD.plan_status
      OR NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at
      OR NEW.past_due_since IS DISTINCT FROM OLD.past_due_since
      OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
      OR NEW.billing_method IS DISTINCT FROM OLD.billing_method
      OR NEW.asaas_customer_id IS DISTINCT FROM OLD.asaas_customer_id
      OR NEW.asaas_subscription_id IS DISTINCT FROM OLD.asaas_subscription_id)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'billing columns are managed by billing'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_account_billing_columns() OWNER TO postgres;

CREATE TABLE IF NOT EXISTS public.billing_events (
  id          TEXT PRIMARY KEY,               -- Asaas event id (evt_...)
  event       TEXT NOT NULL,
  account_id  UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
  payload     JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS billing_events_account_idx
  ON public.billing_events (account_id, received_at DESC);

-- RLS on with no policies: only the service role (webhook) reads
-- or writes this table.
ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_events FROM anon, authenticated;
