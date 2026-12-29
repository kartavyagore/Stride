-- STRIDE AI — Migration 0006
-- Adds optional nullable telemetry columns on `activities` and creates `ai_action_audit`
-- for full auditing of Mission Control AI Agent mutations. Safe & idempotent.

ALTER TABLE public.activities
  ADD COLUMN IF NOT EXISTS gnss_integrity jsonb,
  ADD COLUMN IF NOT EXISTS zk_proof jsonb,
  ADD COLUMN IF NOT EXISTS ode_summary jsonb,
  ADD COLUMN IF NOT EXISTS lyapunov_score numeric(8, 4);

CREATE TABLE IF NOT EXISTS public.ai_action_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES public.ai_conversations(id) ON DELETE SET NULL,
  tool_name text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  summary text NOT NULL,
  previous_state jsonb,
  next_state jsonb,
  confirmed boolean NOT NULL DEFAULT true,
  reverted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_action_audit_user_created_idx
  ON public.ai_action_audit (user_id, created_at DESC);

ALTER TABLE public.ai_action_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_action_audit_owner_select ON public.ai_action_audit;
CREATE POLICY ai_action_audit_owner_select
  ON public.ai_action_audit
  FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS ai_action_audit_owner_insert ON public.ai_action_audit;
CREATE POLICY ai_action_audit_owner_insert
  ON public.ai_action_audit
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS ai_action_audit_owner_update ON public.ai_action_audit;
CREATE POLICY ai_action_audit_owner_update
  ON public.ai_action_audit
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
