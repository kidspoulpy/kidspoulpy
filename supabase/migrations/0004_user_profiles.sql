CREATE TABLE IF NOT EXISTS public.user_profiles (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  phone text NOT NULL,
  document text NOT NULL,
  cep text NOT NULL CHECK (cep ~ '^[0-9]{8}$'),
  street text NOT NULL,
  number text NOT NULL,
  district text NOT NULL,
  extra text NOT NULL DEFAULT '',
  city text NOT NULL,
  state char(2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_profiles FROM anon, authenticated;
GRANT ALL ON public.user_profiles TO service_role;
