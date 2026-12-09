ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS session_id text;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS element_token text;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS session_secret text;
ALTER TABLE public.payment_attempts ADD COLUMN IF NOT EXISTS compat_date text;
