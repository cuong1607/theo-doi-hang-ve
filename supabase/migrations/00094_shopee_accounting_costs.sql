-- ============================================================
-- FEES-3: cost prices straight from accounting (docs/shopee-fee-sync.md).
--
-- READ-ONLY towards accounting: only views and SELECTs. No table, trigger, row or
-- right of receipts, invoices, supplier debt or the cost ledger is changed, and
-- nothing is copied: the numbers are read when a page asks for them.
--
--   accounting_product_costs    current unit cost per product: its latest receipt,
--                               VAT rule of src/lib/inventory-cost/purchase-cost.ts
--                               (= Kế toán → Giá vốn); a combo = sum of its parts
--   shopee_accounting_costs     the same by Shopee variation (old mapping table) and by SKU
--   shopee_costed_fee_lines     accounting first, then shopee_sku_costs (typed in / file)
--   shopee_costed_sales_lines   the same for orders not paid out yet
-- ============================================================
BEGIN;

CREATE VIEW public.accounting_product_costs WITH (security_invoker = true) AS
WITH latest AS MATERIALIZED (
  SELECT DISTINCT ON (i.product_id) i.product_id, i.unit_price, r.receipt_date, r.supplier_id, s.supplier_type
  FROM public.receipt_items i
  JOIN public.receipts r ON r.id = i.receipt_id
  LEFT JOIN public.suppliers s ON s.id = r.supplier_id
  WHERE i.received_qty > 0
  ORDER BY i.product_id, r.receipt_date DESC, r.created_at DESC, i.created_at DESC, i.id
), atomic AS MATERIALIZED (
  -- a company without a known VAT rate: cost unknown, never a guess
  SELECT l.product_id, l.receipt_date,
         round(l.unit_price * CASE WHEN l.supplier_type = 'company' THEN 1 + COALESCE(v.vat_rate, c.default_vat_rate) / 100 ELSE 1 END, 4) AS unit_cost
  FROM latest l
  LEFT JOIN public.invoice_receipt_days d ON d.supplier_id = l.supplier_id AND d.receipt_date = l.receipt_date
  LEFT JOIN public.invoices v ON v.id = d.invoice_id
  LEFT JOIN public.cost_settings c ON c.id
)
SELECT product_id, unit_cost, receipt_date FROM atomic
UNION ALL
SELECT b.combo_product_id, sum(a.unit_cost * b.quantity), max(a.receipt_date)
FROM public.product_combo_components b LEFT JOIN atomic a ON a.product_id = b.component_product_id
GROUP BY 1 HAVING count(*) = count(a.unit_cost);

-- kind manual / auto: key = item/variation; kind sku: key = normalized SKU. An SKU
-- used by two active products is left out.
CREATE VIEW public.shopee_accounting_costs WITH (security_invoker = true) AS
WITH cost AS MATERIALIZED (SELECT product_id, unit_cost FROM public.accounting_product_costs WHERE unit_cost > 0)
SELECT 'sku' AS kind, public.normalize_channel_sku(p.sku) AS key, max(c.unit_cost)::numeric(14,2) AS unit_cost
FROM public.products p LEFT JOIN cost c ON c.product_id = p.id
WHERE p.is_active AND public.normalize_channel_sku(p.sku) IS NOT NULL
GROUP BY 2 HAVING count(*) = 1 AND max(c.unit_cost) IS NOT NULL
UNION ALL
SELECT x.kind, x.key, x.unit_cost::numeric(14,2) FROM (
  SELECT DISTINCT ON (key) CASE WHEN m.mapping_status = 'manual_mapped' THEN 'manual' ELSE 'auto' END AS kind,
         cp.external_item_id || '/' || CASE WHEN m.is_synthetic THEN '0' ELSE m.external_model_id END AS key, c.unit_cost
  FROM public.channel_product_models m
  JOIN public.channel_products cp ON cp.id = m.channel_product_id
  JOIN cost c ON c.product_id = m.internal_product_id
  WHERE NOT m.mapping_review_required
  ORDER BY key, (m.removed_at IS NULL) DESC, (m.mapping_status = 'manual_mapped') DESC, m.id) x;

-- Accounting wins in this order: linked by hand, same SKU as on the order, linked
-- automatically, SKU known from Salework's list.
CREATE OR REPLACE VIEW public.shopee_costed_fee_lines WITH (security_invoker = true) AS
WITH acc AS MATERIALIZED (SELECT kind, key, unit_cost FROM public.shopee_accounting_costs)
SELECT l.*, COALESCE(k.sku, l.sku, l.provider_item_id || '/' || l.provider_model_id) AS cost_key,
       COALESCE(CASE WHEN m.kind = 'manual' THEN m.unit_cost END, s.unit_cost, m.unit_cost, t.unit_cost, a.unit_cost, b.unit_cost)::numeric(14,2) AS unit_cost,
       CASE WHEN COALESCE(m.unit_cost, s.unit_cost, t.unit_cost) IS NOT NULL THEN 'accounting' ELSE COALESCE(a.source, b.source) END AS cost_source
FROM public.shopee_order_fee_lines l
LEFT JOIN acc m ON m.kind <> 'sku' AND m.key = l.provider_item_id || '/' || l.provider_model_id
LEFT JOIN acc s ON s.kind = 'sku' AND s.key = l.sku
LEFT JOIN public.shopee_model_skus k ON k.provider_item_id = l.provider_item_id AND k.provider_model_id = l.provider_model_id
LEFT JOIN acc t ON t.kind = 'sku' AND t.key = k.sku
LEFT JOIN public.shopee_sku_costs a ON a.sku = COALESCE(k.sku, l.sku, l.provider_item_id || '/' || l.provider_model_id)
LEFT JOIN public.shopee_sku_costs b ON b.sku = l.sku;

CREATE VIEW public.shopee_costed_sales_lines WITH (security_invoker = true) AS
WITH acc AS MATERIALIZED (SELECT kind, key, unit_cost FROM public.shopee_accounting_costs)
SELECT f.shop_id, f.provider_order_id, f.provider_item_id, f.report_date, f.quantity, f.gross_amount, f.valid_quantity, f.valid_amount, f.is_free_gift, f.is_cancelled, f.is_valid_for_sales,
       COALESCE(k.sku, NULLIF(lower(btrim(f.model_sku)), ''), f.provider_item_id || '/' || COALESCE(f.provider_model_id, '0')) AS cost_key,
       COALESCE(CASE WHEN m.kind = 'manual' THEN m.unit_cost END, s.unit_cost, m.unit_cost, t.unit_cost, a.unit_cost, b.unit_cost)::numeric(14,2) AS unit_cost,
       CASE WHEN COALESCE(m.unit_cost, s.unit_cost, t.unit_cost) IS NOT NULL THEN 'accounting' ELSE COALESCE(a.source, b.source) END AS cost_source
FROM public.shopee_product_sales_facts f
LEFT JOIN acc m ON m.kind <> 'sku' AND m.key = f.provider_item_id || '/' || COALESCE(f.provider_model_id, '0')
LEFT JOIN acc s ON s.kind = 'sku' AND s.key = NULLIF(lower(btrim(f.model_sku)), '')
LEFT JOIN public.shopee_model_skus k ON k.provider_item_id = f.provider_item_id AND k.provider_model_id = COALESCE(f.provider_model_id, '0')
LEFT JOIN acc t ON t.kind = 'sku' AND t.key = k.sku
LEFT JOIN public.shopee_sku_costs a ON a.sku = COALESCE(k.sku, NULLIF(lower(btrim(f.model_sku)), ''), f.provider_item_id || '/' || COALESCE(f.provider_model_id, '0'))
LEFT JOIN public.shopee_sku_costs b ON b.sku = NULLIF(lower(btrim(f.model_sku)), '');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounting_product_costs', 'shopee_accounting_costs', 'shopee_costed_fee_lines', 'shopee_costed_sales_lines'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- Same as 00093, with the cost taken from shopee_costed_sales_lines.
CREATE OR REPLACE FUNCTION public.shopee_business_days(p_shop_ids uuid[], p_from date, p_to date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' SET enable_nestloop = off SET jit = off AS $$
  WITH rate AS (
    SELECT i.shop_id, t.net / t.gross AS net, i.affiliate_fee / t.gross AS affiliate, i.seller_voucher / t.gross AS voucher, i.shipping_cost / t.gross AS shipping
    FROM (SELECT public.shopee_margin_import_in_use(s.id) AS id FROM unnest(p_shop_ids) AS s(id)) u
    JOIN public.shopee_margin_imports i ON i.id = u.id
    JOIN (SELECT m.import_id, sum(m.net_revenue)::numeric AS net, NULLIF(sum(m.gross_value), 0)::numeric AS gross FROM public.shopee_product_margins m GROUP BY 1) t ON t.import_id = i.id
  ), fact AS (
    SELECT * FROM public.shopee_costed_sales_lines f WHERE f.shop_id = ANY (p_shop_ids) AND f.report_date BETWEEN p_from - 2 AND p_to + 2
  ), placed AS (
    SELECT shop_id, provider_order_id, min(report_date) AS day FROM fact GROUP BY 1, 2
  ), fee AS (
    SELECT l.shop_id, l.provider_order_id, min(l.order_date) AS day, sum(l.placed_value) AS placed, sum(l.kept_value) AS kept, sum(l.net_revenue) AS net,
           sum(l.affiliate_fee) AS affiliate, sum(l.seller_voucher) AS voucher, sum(l.shipping_cost) AS shipping,
           COALESCE(sum(l.unit_cost * l.quantity * l.kept_value / NULLIF(l.placed_value, 0)), 0) AS cost,
           COALESCE(sum(l.unit_cost * l.quantity) FILTER (WHERE l.placed_value = 0), 0) AS gift_cost,
           COALESCE(sum(l.kept_value) FILTER (WHERE l.unit_cost IS NULL), 0) AS no_cost
    FROM public.shopee_costed_fee_lines l
    WHERE l.shop_id = ANY (p_shop_ids) AND l.order_date BETWEEN p_from - 2 AND p_to + 2
    GROUP BY 1, 2
  ), done AS (
    SELECT fee.shop_id, COALESCE(placed.day, fee.day) AS day, count(*) AS orders, sum(fee.placed) AS placed, sum(kept) AS value, sum(net) AS net, sum(affiliate) AS affiliate, sum(voucher) AS voucher, sum(shipping) AS shipping,
           sum(cost + CASE WHEN fee.placed > 0 THEN gift_cost * kept / fee.placed ELSE gift_cost END) AS cost, sum(no_cost) AS no_cost
    FROM fee LEFT JOIN placed USING (shop_id, provider_order_id) GROUP BY 1, 2
  ), wait AS (
    SELECT f.shop_id, f.report_date AS day,
           count(DISTINCT f.provider_order_id) FILTER (WHERE f.is_valid_for_sales) AS orders, sum(f.valid_amount) AS value,
           COALESCE(sum(f.unit_cost * CASE WHEN f.is_free_gift THEN f.quantity ELSE f.valid_quantity END) FILTER (WHERE f.is_valid_for_sales), 0) AS cost,
           COALESCE(sum(f.valid_amount) FILTER (WHERE f.unit_cost IS NULL), 0) AS no_cost,
           count(DISTINCT f.provider_order_id) FILTER (WHERE f.is_cancelled) AS cancelled_orders,
           COALESCE(sum(f.gross_amount) FILTER (WHERE f.is_cancelled AND NOT f.is_free_gift), 0) AS cancelled
    FROM fact f
    LEFT JOIN fee ON fee.shop_id = f.shop_id AND fee.provider_order_id = f.provider_order_id
    WHERE fee.shop_id IS NULL
    GROUP BY 1, 2
  ), ads AS (
    SELECT p.shop_id, p.report_date AS day, sum(p.expense) AS spend FROM public.shopee_ads_shop_daily_performance p
    WHERE p.shop_id = ANY (p_shop_ids) AND p.report_date BETWEEN p_from AND p_to GROUP BY 1, 2
  ), days AS (
    SELECT s.id AS shop_id, d::date AS day FROM unnest(p_shop_ids) AS s(id) CROSS JOIN generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'shopId', days.shop_id, 'day', days.day, 'feeKnown', rate.net IS NOT NULL,
    'doneOrders', COALESCE(done.orders, 0), 'doneValue', COALESCE(done.value, 0), 'refund', COALESCE(done.placed - done.value, 0), 'doneNet', COALESCE(done.net, 0),
    'doneAffiliate', COALESCE(done.affiliate, 0), 'doneVoucher', COALESCE(done.voucher, 0), 'doneShipping', COALESCE(done.shipping, 0),
    'doneCost', round(COALESCE(done.cost, 0)), 'waitCost', round(COALESCE(wait.cost, 0)), 'noCostValue', round(COALESCE(done.no_cost, 0) + COALESCE(wait.no_cost, 0)),
    'waitOrders', COALESCE(wait.orders, 0), 'waitValue', round(COALESCE(wait.value, 0)), 'waitNet', round(COALESCE(wait.value * rate.net, 0)),
    'waitAffiliate', round(COALESCE(wait.value * rate.affiliate, 0)), 'waitVoucher', round(COALESCE(wait.value * rate.voucher, 0)), 'waitShipping', round(COALESCE(wait.value * rate.shipping, 0)),
    'cancelledOrders', COALESCE(wait.cancelled_orders, 0), 'cancelled', round(COALESCE(wait.cancelled, 0)), 'ads', round(COALESCE(ads.spend, 0))) ORDER BY days.day, days.shop_id), '[]'::jsonb)
  FROM days
  LEFT JOIN done USING (shop_id, day)
  LEFT JOIN wait USING (shop_id, day)
  LEFT JOIN ads USING (shop_id, day)
  LEFT JOIN rate USING (shop_id);
$$;

-- What was sold in the last p_days days, by where its cost price comes from
-- (null = none), and the SKUs without an accounting price: why, those without any
-- price first, then by value.
CREATE FUNCTION public.shopee_cost_coverage(p_shop_ids uuid[], p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' SET enable_nestloop = off SET jit = off AS $$
  WITH sales AS MATERIALIZED (
    SELECT shop_id, provider_order_id, provider_item_id, cost_key, unit_cost, cost_source, valid_amount AS value FROM public.shopee_costed_sales_lines
    WHERE shop_id = ANY (p_shop_ids) AND report_date >= current_date - p_days AND is_valid_for_sales
  ), line AS (
    SELECT * FROM sales
    UNION ALL
    SELECT l.shop_id, l.provider_order_id, l.provider_item_id, l.cost_key, l.unit_cost, l.cost_source, l.placed_value FROM public.shopee_costed_fee_lines l
    LEFT JOIN (SELECT DISTINCT shop_id, provider_order_id FROM sales) x ON x.shop_id = l.shop_id AND x.provider_order_id = l.provider_order_id
    WHERE l.shop_id = ANY (p_shop_ids) AND l.order_date >= current_date - p_days AND x.shop_id IS NULL
  ), sku AS (
    SELECT cost_key, cost_source, min(provider_item_id) AS item, count(DISTINCT provider_order_id) AS orders, sum(value) AS value, max(unit_cost) AS unit_cost FROM line GROUP BY 1, 2
  ), product AS (
    SELECT public.normalize_channel_sku(p.sku) AS key, count(*) AS n FROM public.products p WHERE p.is_active GROUP BY 1
  )
  SELECT jsonb_build_object(
    'sources', (SELECT COALESCE(jsonb_agg(jsonb_build_object('source', g.cost_source, 'skus', g.skus, 'value', g.value) ORDER BY g.value DESC), '[]'::jsonb) FROM (SELECT cost_source, count(*) AS skus, sum(value) AS value FROM sku GROUP BY 1) g),
    'unmatched', (SELECT COALESCE(jsonb_agg(to_jsonb(u) ORDER BY (u.source IS NULL) DESC, u.value DESC, u.sku), '[]'::jsonb) FROM (
      SELECT k.cost_key AS sku, (SELECT min(p.name) FROM public.shopee_products p WHERE p.provider_item_id = k.item) AS name, k.orders, k.value, k.cost_source AS source, k.unit_cost AS "unitCost",
             CASE WHEN r.n IS NULL THEN 'not_found' WHEN r.n > 1 THEN 'duplicate' ELSE 'no_price' END AS reason
      FROM sku k LEFT JOIN product r ON r.key = k.cost_key
      WHERE k.cost_source IS DISTINCT FROM 'accounting' ORDER BY (k.cost_source IS NULL) DESC, k.value DESC, k.cost_key LIMIT 200) u));
$$;
REVOKE EXECUTE ON FUNCTION public.shopee_cost_coverage(uuid[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shopee_cost_coverage(uuid[], integer) TO service_role;

-- The stored product margins take the new prices now instead of tomorrow morning.
SELECT public.refresh_shopee_fee_margins(f.shop_id, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) FROM public.shopee_fee_sync_settings f WHERE f.synced_to IS NOT NULL;

COMMIT;
