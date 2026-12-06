CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, email text NOT NULL UNIQUE,
  salt text NOT NULL, password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.sessions (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id), quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 20),
  total_cents integer NOT NULL CHECK(total_cents > 0), shipping_cents integer NOT NULL CHECK(shipping_cents BETWEEN 401 AND 999),
  address jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), payment_status text NOT NULL DEFAULT 'novo',
  payment_id text, provider text NOT NULL, payment_method text, shipping_status text, shipping_updated_at timestamptz
);
CREATE INDEX IF NOT EXISTS orders_user_created_idx ON public.orders(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS public.login_attempts (
  bucket text PRIMARY KEY, attempt_count integer NOT NULL DEFAULT 0, expires_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS public.payment_attempts (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  claim text NOT NULL, gateway text NOT NULL, pix_code text, qr_url text, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.users,public.sessions,public.orders,public.login_attempts,public.payment_attempts FROM anon,authenticated;
