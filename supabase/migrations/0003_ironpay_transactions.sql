CREATE TABLE IF NOT EXISTS public.payment_transactions (
  transaction_hash text PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_transactions_order_idx ON public.payment_transactions(order_id,created_at DESC);
