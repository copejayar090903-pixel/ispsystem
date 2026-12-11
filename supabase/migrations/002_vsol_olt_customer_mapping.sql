ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS olt_pon text,
  ADD COLUMN IF NOT EXISTS olt_onu_id text,
  ADD COLUMN IF NOT EXISTS olt_onu_serial text;
