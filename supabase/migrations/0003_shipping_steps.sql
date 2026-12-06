-- Migrate old 5-step shipping_status slugs to the new 11-step slugs.
-- Orders already in transit keep their proportional position in the new sequence.
UPDATE public.orders SET shipping_status = CASE shipping_status
  WHEN 'preparando'  THEN 'saiu_loja'
  WHEN 'em_rota'     THEN 'saiu_entrega_1'
  WHEN 'no_estado'   THEN 'chegou_estado'
  WHEN 'na_cidade'   THEN 'chegou_cidade'
  WHEN 'entregue'    THEN 'entregue'
  ELSE shipping_status
END
WHERE shipping_status IN ('preparando','em_rota','no_estado','na_cidade','entregue');
