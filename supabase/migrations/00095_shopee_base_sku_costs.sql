-- ============================================================
-- FEES-4: accounting price by base SKU (docs/shopee-fee-sync.md).
--
-- Many Shopee SKUs are the accounting SKU, a space, then the pattern:
--   "rug_2mx3m pattern_ 17_2mx3m"  →  "rug_2mx3m"
-- When the full SKU has no accounting price, the part before the first space is
-- looked up. It must be the SKU of exactly one active product; otherwise the price
-- stays unknown. A price typed in for the full SKU wins, for a pattern that costs
-- more or less than the others. Accounting itself is only read, as in 00094.
-- ============================================================
BEGIN;

-- null when the SKU has no pattern after it (no regular expression: it runs per order line)
CREATE FUNCTION public.shopee_base_sku(p_sku text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT CASE WHEN p_sku LIKE '% %' THEN split_part(p_sku, ' ', 1) END $$;
REVOKE EXECUTE ON FUNCTION public.shopee_base_sku(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shopee_base_sku(text) TO service_role;

-- Order: accounting by link or full SKU, typed in, accounting by base SKU, Salework file.
CREATE OR REPLACE VIEW public.shopee_costed_fee_lines WITH (security_invoker = true) AS
WITH acc AS MATERIALIZED (SELECT kind, key, unit_cost FROM public.shopee_accounting_costs)
SELECT l.*, COALESCE(k.sku, l.sku, l.provider_item_id || '/' || l.provider_model_id) AS cost_key,
       COALESCE(CASE WHEN m.kind = 'manual' THEN m.unit_cost END, s.unit_cost, m.unit_cost, t.unit_cost,
                CASE WHEN a.source = 'manual' THEN a.unit_cost END, CASE WHEN b.source = 'manual' THEN b.unit_cost END, u.unit_cost, w.unit_cost, a.unit_cost, b.unit_cost)::numeric(14,2) AS unit_cost,
       CASE WHEN COALESCE(m.unit_cost, s.unit_cost, t.unit_cost) IS NOT NULL THEN 'accounting' WHEN 'manual' IN (a.source, b.source) THEN 'manual'
            WHEN COALESCE(u.unit_cost, w.unit_cost) IS NOT NULL THEN 'accounting_base' ELSE COALESCE(a.source, b.source) END AS cost_source
FROM public.shopee_order_fee_lines l
LEFT JOIN acc m ON m.kind <> 'sku' AND m.key = l.provider_item_id || '/' || l.provider_model_id
LEFT JOIN acc s ON s.kind = 'sku' AND s.key = l.sku
LEFT JOIN acc u ON u.kind = 'sku' AND u.key = public.shopee_base_sku(l.sku)
LEFT JOIN public.shopee_model_skus k ON k.provider_item_id = l.provider_item_id AND k.provider_model_id = l.provider_model_id
LEFT JOIN acc t ON t.kind = 'sku' AND t.key = k.sku
LEFT JOIN acc w ON w.kind = 'sku' AND w.key = public.shopee_base_sku(k.sku)
LEFT JOIN public.shopee_sku_costs a ON a.sku = COALESCE(k.sku, l.sku, l.provider_item_id || '/' || l.provider_model_id)
LEFT JOIN public.shopee_sku_costs b ON b.sku = l.sku;

CREATE OR REPLACE VIEW public.shopee_costed_sales_lines WITH (security_invoker = true) AS
WITH acc AS MATERIALIZED (SELECT kind, key, unit_cost FROM public.shopee_accounting_costs)
SELECT f.shop_id, f.provider_order_id, f.provider_item_id, f.report_date, f.quantity, f.gross_amount, f.valid_quantity, f.valid_amount, f.is_free_gift, f.is_cancelled, f.is_valid_for_sales,
       COALESCE(k.sku, NULLIF(lower(btrim(f.model_sku)), ''), f.provider_item_id || '/' || COALESCE(f.provider_model_id, '0')) AS cost_key,
       COALESCE(CASE WHEN m.kind = 'manual' THEN m.unit_cost END, s.unit_cost, m.unit_cost, t.unit_cost,
                CASE WHEN a.source = 'manual' THEN a.unit_cost END, CASE WHEN b.source = 'manual' THEN b.unit_cost END, u.unit_cost, w.unit_cost, a.unit_cost, b.unit_cost)::numeric(14,2) AS unit_cost,
       CASE WHEN COALESCE(m.unit_cost, s.unit_cost, t.unit_cost) IS NOT NULL THEN 'accounting' WHEN 'manual' IN (a.source, b.source) THEN 'manual'
            WHEN COALESCE(u.unit_cost, w.unit_cost) IS NOT NULL THEN 'accounting_base' ELSE COALESCE(a.source, b.source) END AS cost_source
FROM public.shopee_product_sales_facts f
LEFT JOIN acc m ON m.kind <> 'sku' AND m.key = f.provider_item_id || '/' || COALESCE(f.provider_model_id, '0')
LEFT JOIN acc s ON s.kind = 'sku' AND s.key = NULLIF(lower(btrim(f.model_sku)), '')
LEFT JOIN acc u ON u.kind = 'sku' AND u.key = public.shopee_base_sku(NULLIF(lower(btrim(f.model_sku)), ''))
LEFT JOIN public.shopee_model_skus k ON k.provider_item_id = f.provider_item_id AND k.provider_model_id = COALESCE(f.provider_model_id, '0')
LEFT JOIN acc t ON t.kind = 'sku' AND t.key = k.sku
LEFT JOIN acc w ON w.kind = 'sku' AND w.key = public.shopee_base_sku(k.sku)
LEFT JOIN public.shopee_sku_costs a ON a.sku = COALESCE(k.sku, NULLIF(lower(btrim(f.model_sku)), ''), f.provider_item_id || '/' || COALESCE(f.provider_model_id, '0'))
LEFT JOIN public.shopee_sku_costs b ON b.sku = NULLIF(lower(btrim(f.model_sku)), '');

-- Same as 00094, with the prices taken by base SKU listed too (after those without any).
CREATE OR REPLACE FUNCTION public.shopee_cost_coverage(p_shop_ids uuid[], p_days integer DEFAULT 30) RETURNS jsonb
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
      SELECT k.cost_key AS sku, (SELECT min(p.name) FROM public.shopee_products p WHERE p.provider_item_id = k.item) AS name, k.orders, k.value, k.cost_source AS source, k.unit_cost AS "unitCost", CASE WHEN k.cost_source = 'accounting_base' THEN public.shopee_base_sku(k.cost_key) END AS "baseSku",
             CASE WHEN r.n IS NULL THEN 'not_found' WHEN r.n > 1 THEN 'duplicate' ELSE 'no_price' END AS reason
      FROM sku k LEFT JOIN product r ON r.key = k.cost_key
      WHERE k.cost_source IS DISTINCT FROM 'accounting' ORDER BY (k.cost_source IS NULL) DESC, k.value DESC, k.cost_key LIMIT 200) u));
$$;

SELECT public.refresh_shopee_fee_margins(f.shop_id, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) FROM public.shopee_fee_sync_settings f WHERE f.synced_to IS NOT NULL;

COMMIT;
