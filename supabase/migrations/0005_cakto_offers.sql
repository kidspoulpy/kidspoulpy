CREATE TABLE IF NOT EXISTS public.cakto_offers (
  product_id text NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  offer_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, amount_cents),
  UNIQUE (offer_id)
);

ALTER TABLE public.cakto_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cakto_offers FROM anon, authenticated;
GRANT ALL ON public.cakto_offers TO service_role;
