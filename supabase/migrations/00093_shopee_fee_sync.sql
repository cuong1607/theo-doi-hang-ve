-- FEES-1: platform fees read from Shopee (get_escrow_list + get_escrow_detail*)
-- and a cost price per SKU, so margins refresh without uploading a file
-- (docs/shopee-fee-sync.md). READ ONLY towards Shopee.
--
--   shopee_fee_sync_settings   per-shop switch (default OFF) + progress
--   shopee_order_fee_lines     payout per order line; no buyer data
--   shopee_sku_costs           cost price per SKU, shared by all shops
--   shopee_model_skus          Shopee variation → SKU, as mapped in Salework
--   shopee_operating_costs     wages, rent, packing: per month or per order
--   shopee_other_cost_settings or one percentage of revenue instead of that list
--   shopee_margin_imports      + source: margins computed here ('shopee') are stored
--                              like an uploaded file, so every reader keeps working
BEGIN;

ALTER TABLE public.channel_sync_jobs DROP CONSTRAINT channel_sync_jobs_sync_type_check;
ALTER TABLE public.channel_sync_jobs ADD CONSTRAINT channel_sync_jobs_sync_type_check
  CHECK (sync_type IN (
    'product', 'order', 'escrow', 'income', 'return', 'payout', 'return_logistics', 'failed_delivery',
    'ads_campaign_read', 'ads_campaign_performance_read', 'ads_shop_performance_read',
    'ads_shop_hourly_read', 'ads_campaign_hourly_read',
    'ads_product_enrichment_read',
    'product_sales_facts_read', 'product_extra_info_read', 'order_fees_read'
  ));

CREATE TABLE public.shopee_fee_sync_settings (
  shop_id      uuid        PRIMARY KEY REFERENCES public.shops(id) ON DELETE CASCADE,
  enabled      boolean     NOT NULL DEFAULT false,
  -- every order released before this moment is stored
  synced_to    timestamptz,
  last_slot_at timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid        REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE TABLE public.shopee_order_fee_lines (
  shop_id               uuid        NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  provider_order_id     text        NOT NULL CHECK (length(provider_order_id) BETWEEN 1 AND 64),
  provider_line_item_id text        NOT NULL CHECK (length(provider_line_item_id) BETWEEN 1 AND 32),
  order_date            date        NOT NULL,
  released_at           timestamptz NOT NULL,
  provider_item_id      text        NOT NULL CHECK (provider_item_id ~ '^[0-9]{1,20}$'),
  provider_model_id     text        NOT NULL CHECK (provider_model_id ~ '^[0-9]{1,20}$'),
  sku                   text        CHECK (sku = lower(btrim(sku)) AND sku <> ''),
  quantity              integer     NOT NULL CHECK (quantity > 0),
  -- selling value as ordered / after refunds; payout before any ads money. VND.
  placed_value          bigint      NOT NULL CHECK (placed_value >= 0),
  kept_value            bigint      NOT NULL CHECK (kept_value BETWEEN 0 AND placed_value),
  net_revenue           bigint      NOT NULL,
  ad_top_up             bigint      NOT NULL DEFAULT 0,
  -- parts of kept_value − net_revenue; the rest is platform fees and withheld tax
  affiliate_fee         bigint      NOT NULL DEFAULT 0,
  seller_voucher        bigint      NOT NULL DEFAULT 0,
  shipping_cost         bigint      NOT NULL DEFAULT 0,
  PRIMARY KEY (shop_id, provider_order_id, provider_line_item_id)
);
CREATE INDEX idx_shopee_order_fee_lines_date ON public.shopee_order_fee_lines (shop_id, order_date);

CREATE TABLE public.shopee_sku_costs (
  sku        text          PRIMARY KEY CHECK (sku = lower(btrim(sku)) AND length(sku) BETWEEN 1 AND 200),
  unit_cost  numeric(14,2) NOT NULL CHECK (unit_cost > 0),
  source     text          NOT NULL CHECK (source IN ('salework', 'manual')),
  updated_at timestamptz   NOT NULL DEFAULT now(),
  updated_by uuid          REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE TABLE public.shopee_model_skus (
  provider_item_id  text NOT NULL CHECK (provider_item_id ~ '^[0-9]{1,20}$'),
  provider_model_id text NOT NULL CHECK (provider_model_id ~ '^[0-9]{1,20}$'),
  sku               text NOT NULL CHECK (sku = lower(btrim(sku)) AND length(sku) BETWEEN 1 AND 200),
  PRIMARY KEY (provider_item_id, provider_model_id)
);

-- Wages, rent, packing…: typed in at /shopee/margins, taken off the profit.
CREATE TABLE public.shopee_operating_costs (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text        NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  kind       text        NOT NULL CHECK (kind IN ('monthly', 'per_order')),
  amount     bigint      NOT NULL CHECK (amount BETWEEN 1 AND 100000000000),
  -- NULL = all shops together
  shop_id    uuid        REFERENCES public.shops(id) ON DELETE CASCADE,
  from_month date        NOT NULL CHECK (extract(day FROM from_month) = 1),
  -- last month it applies; NULL = until further notice
  to_month   date        CHECK (extract(day FROM to_month) = 1 AND to_month >= from_month),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid        REFERENCES public.profiles(id) ON DELETE SET NULL
);

-- One row: other costs as a share of revenue. Set = used in place of the list above.
CREATE TABLE public.shopee_other_cost_settings (
  id          boolean      PRIMARY KEY DEFAULT true CHECK (id),
  revenue_pct numeric(5,2) CHECK (revenue_pct > 0 AND revenue_pct <= 100),
  updated_at  timestamptz  NOT NULL DEFAULT now(),
  updated_by  uuid         REFERENCES public.profiles(id) ON DELETE SET NULL
);

-- Server only: cost prices and payouts are never readable from the browser key.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shopee_fee_sync_settings', 'shopee_order_fee_lines', 'shopee_sku_costs', 'shopee_model_skus', 'shopee_operating_costs', 'shopee_other_cost_settings'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- cost_key = the SKU a cost is entered under: Salework's mapping, else the shop's
-- own SKU on Shopee, else item/variation. Either known SKU may carry the cost.
CREATE VIEW public.shopee_costed_fee_lines WITH (security_invoker = true) AS
SELECT l.*, COALESCE(k.sku, l.sku, l.provider_item_id || '/' || l.provider_model_id) AS cost_key,
       COALESCE(a.unit_cost, b.unit_cost) AS unit_cost
FROM public.shopee_order_fee_lines l
LEFT JOIN public.shopee_model_skus k ON k.provider_item_id = l.provider_item_id AND k.provider_model_id = l.provider_model_id
LEFT JOIN public.shopee_sku_costs a ON a.sku = COALESCE(k.sku, l.sku, l.provider_item_id || '/' || l.provider_model_id)
LEFT JOIN public.shopee_sku_costs b ON b.sku = l.sku;
REVOKE ALL ON public.shopee_costed_fee_lines FROM anon, authenticated;
GRANT SELECT ON public.shopee_costed_fee_lines TO service_role;

-- An order is replaced as a whole: reading it twice changes nothing.
CREATE FUNCTION public.save_shopee_order_fees(p_shop_id uuid, p_rows jsonb) RETURNS integer
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  DELETE FROM public.shopee_order_fee_lines
  WHERE shop_id = p_shop_id AND provider_order_id IN (SELECT DISTINCT r->>'orderId' FROM jsonb_array_elements(p_rows) r);
  INSERT INTO public.shopee_order_fee_lines (shop_id, provider_order_id, provider_line_item_id, order_date, released_at, provider_item_id, provider_model_id, sku, quantity, placed_value, kept_value, net_revenue, ad_top_up, affiliate_fee, seller_voucher, shipping_cost)
  SELECT p_shop_id, x."orderId", x."lineId", x."orderDate", x."releasedAt", x."itemId", x."modelId", x.sku, x.quantity, x."placedValue", x."keptValue", x."netRevenue", x."adTopUp", x."affiliateFee", x."sellerVoucher", x."shippingCost"
  FROM jsonb_to_recordset(p_rows) AS x("orderId" text, "lineId" text, "orderDate" date, "releasedAt" timestamptz, "itemId" text, "modelId" text, sku text, quantity integer, "placedValue" bigint, "keptValue" bigint, "netRevenue" bigint, "adTopUp" bigint, "affiliateFee" bigint, "sellerVoucher" bigint, "shippingCost" bigint);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

-- A price typed by hand is never overwritten by a file.
CREATE FUNCTION public.save_shopee_sku_costs(p_costs jsonb, p_models jsonb, p_source text, p_user_id uuid) RETURNS integer
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  INSERT INTO public.shopee_sku_costs AS c (sku, unit_cost, source, updated_by)
  SELECT x.sku, x."unitCost", p_source, p_user_id FROM jsonb_to_recordset(p_costs) AS x(sku text, "unitCost" numeric)
  ON CONFLICT (sku) DO UPDATE SET unit_cost = EXCLUDED.unit_cost, source = EXCLUDED.source, updated_at = now(), updated_by = EXCLUDED.updated_by
  WHERE p_source = 'manual' OR c.source <> 'manual';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  INSERT INTO public.shopee_model_skus AS m (provider_item_id, provider_model_id, sku)
  SELECT x."itemId", x."modelId", x.sku FROM jsonb_to_recordset(p_models) AS x("itemId" text, "modelId" text, sku text)
  ON CONFLICT (provider_item_id, provider_model_id) DO UPDATE SET sku = EXCLUDED.sku WHERE m.sku <> EXCLUDED.sku;
  RETURN v_count;
END $$;

ALTER TABLE public.shopee_margin_imports ADD COLUMN source text NOT NULL DEFAULT 'salework' CHECK (source IN ('salework', 'shopee')),
  ADD COLUMN affiliate_fee bigint NOT NULL DEFAULT 0, ADD COLUMN seller_voucher bigint NOT NULL DEFAULT 0, ADD COLUMN shipping_cost bigint NOT NULL DEFAULT 0;

-- Margins per product from the stored lines: orders placed 14–43 days ago, so that
-- nearly all are settled (the same period advised for a Salework file). One
-- snapshot per shop and day. Gifts (value 0) are a cost of the products they came
-- with. Goods of a refunded order came back: no cost.
-- (Hash joins only: right after a cost upload the planner has no statistics yet. No
-- JIT: compiling costs 2 seconds here, the calculation itself 0,4.)
CREATE FUNCTION public.refresh_shopee_fee_margins(p_shop_id uuid, p_today date) RETURNS integer
LANGUAGE plpgsql SET search_path = '' SET enable_nestloop = off SET jit = off AS $$
DECLARE
  v_id uuid;
  v_count integer;
  v_file uuid;
BEGIN
  DELETE FROM public.shopee_margin_imports
  WHERE shop_id = p_shop_id AND source = 'shopee' AND (imported_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;

  INSERT INTO public.shopee_margin_imports (shop_id, file_shop_name, period_from, period_to, orders_done, orders_lost, orders_skipped, ad_top_up, source, affiliate_fee, seller_voucher, shipping_cost)
  SELECT p_shop_id, (SELECT s.shop_name FROM public.shops s WHERE s.id = p_shop_id), min(o.order_date), max(o.order_date),
         count(*) FILTER (WHERE o.kept * 2 >= o.placed), count(*) FILTER (WHERE o.kept * 2 < o.placed), 0, sum(o.top_up), 'shopee', sum(o.affiliate), sum(o.voucher), sum(o.shipping)
  FROM (SELECT min(l.order_date) AS order_date, sum(l.kept_value) AS kept, sum(l.placed_value) AS placed, sum(l.ad_top_up) AS top_up,
               sum(l.affiliate_fee) AS affiliate, sum(l.seller_voucher) AS voucher, sum(l.shipping_cost) AS shipping
        FROM public.shopee_order_fee_lines l
        WHERE l.shop_id = p_shop_id AND l.order_date BETWEEN p_today - 43 AND p_today - 14
        GROUP BY l.provider_order_id) o
  HAVING count(*) > 0
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN 0; END IF;

  -- Failed deliveries may be missing from Shopee's list of paid orders: a recent
  -- Salework file, which has them, sets the least share of lost orders.
  SELECT i.id INTO v_file FROM public.shopee_margin_imports i
  WHERE i.shop_id = p_shop_id AND i.source = 'salework' AND i.period_to >= p_today - 90
  ORDER BY i.imported_at DESC, i.id LIMIT 1;

  WITH l AS (
    SELECT * FROM public.shopee_costed_fee_lines x WHERE x.shop_id = p_shop_id AND x.order_date BETWEEN p_today - 43 AND p_today - 14
  ), o AS (
    SELECT provider_order_id, sum(placed_value) AS placed, COALESCE(sum(unit_cost * quantity) FILTER (WHERE placed_value = 0), 0) AS gift_cost FROM l GROUP BY 1
  ), p AS (
    SELECT l.provider_item_id AS item, count(DISTINCT l.provider_order_id) AS orders,
           count(DISTINCT l.provider_order_id) FILTER (WHERE l.kept_value * 2 < l.placed_value) AS lost,
           sum(l.quantity) AS units, sum(l.kept_value) AS gross, sum(l.placed_value) AS placed, sum(l.net_revenue) AS net,
           sum((COALESCE(l.unit_cost, 0) * l.quantity + o.gift_cost * l.placed_value / o.placed) * l.kept_value / l.placed_value) AS cost,
           COALESCE(sum(l.kept_value) FILTER (WHERE l.unit_cost IS NULL), 0) AS missing
    FROM l JOIN o USING (provider_order_id)
    WHERE l.placed_value > 0
    GROUP BY 1
  )
  INSERT INTO public.shopee_product_margins (import_id, provider_item_id, product_name, orders, lost_orders, units, gross_value, placed_value, net_revenue, cost, missing_cost_value)
  SELECT v_id, p.item, COALESCE(sp.name, p.item), p.orders,
         GREATEST(p.lost, CASE WHEN f.orders > 0 THEN round(p.orders * f.lost_orders::numeric / f.orders) ELSE 0 END),
         p.units, p.gross, GREATEST(p.placed, CASE WHEN f.gross_value > 0 THEN round(p.gross * f.placed_value::numeric / f.gross_value) ELSE 0 END),
         p.net, round(p.cost), p.missing
  FROM p
  LEFT JOIN public.shopee_products sp ON sp.shop_id = p_shop_id AND sp.provider_item_id = p.item
  LEFT JOIN public.shopee_product_margins f ON f.import_id = v_file AND f.provider_item_id = p.item;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  DELETE FROM public.shopee_order_fee_lines WHERE shop_id = p_shop_id AND order_date < p_today - 180;
  RETURN v_count;
END $$;

-- The margins in use of one shop: the numbers from Shopee win while they are fresh
-- (7 days) and have cost prices; otherwise the newest upload.
CREATE FUNCTION public.shopee_margin_import_in_use(p_shop_id uuid, p_source text DEFAULT NULL) RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT x.id FROM public.shopee_margin_imports x
  WHERE x.shop_id = p_shop_id AND (p_source IS NULL OR x.source = p_source)
  ORDER BY (x.source = 'shopee' AND x.imported_at > now() - interval '7 days'
            AND EXISTS (SELECT 1 FROM public.shopee_product_margins c WHERE c.import_id = x.id AND c.cost > 0)) DESC,
           x.imported_at DESC, x.id
  LIMIT 1;
$$;

-- + p_source, + source.
DROP FUNCTION public.shopee_latest_margins(uuid[]);
CREATE FUNCTION public.shopee_latest_margins(p_shop_ids uuid[], p_source text DEFAULT NULL)
RETURNS TABLE (shop_id uuid, file_shop_name text, period_from date, period_to date, orders_done integer, orders_lost integer, orders_skipped integer, ad_top_up bigint, imported_at timestamptz, products jsonb, source text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT i.shop_id, i.file_shop_name, i.period_from, i.period_to, i.orders_done, i.orders_lost, i.orders_skipped, i.ad_top_up, i.imported_at,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('itemId', m.provider_item_id, 'name', m.product_name, 'orders', m.orders, 'lostOrders', m.lost_orders, 'units', m.units, 'grossValue', m.gross_value, 'placedValue', m.placed_value,
                                                       'netRevenue', m.net_revenue, 'cost', m.cost, 'missingCostValue', m.missing_cost_value)
                                    ORDER BY m.gross_value DESC, m.provider_item_id)
                   FROM public.shopee_product_margins m WHERE m.import_id = i.id), '[]'::jsonb), i.source
  FROM (SELECT DISTINCT public.shopee_margin_import_in_use(s.id, p_source) AS id FROM unnest(p_shop_ids) AS s(id)) u
  JOIN public.shopee_margin_imports i ON i.id = u.id
  ORDER BY i.shop_id;
$$;

-- SKUs sold in the last 60 days without a cost price, most value first.
CREATE FUNCTION public.shopee_missing_sku_costs(p_shop_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.value DESC, t.sku), '[]'::jsonb)
  FROM (SELECT l.cost_key AS sku, min(p.name) AS name, count(DISTINCT l.provider_order_id) AS orders, sum(l.placed_value) AS value
        FROM public.shopee_costed_fee_lines l
        LEFT JOIN public.shopee_products p ON p.shop_id = l.shop_id AND p.provider_item_id = l.provider_item_id
        WHERE l.shop_id = ANY (p_shop_ids) AND l.unit_cost IS NULL AND l.order_date >= current_date - 60
        GROUP BY l.cost_key
        ORDER BY sum(l.placed_value) DESC, l.cost_key LIMIT 200) t;
$$;

-- "Kết quả kinh doanh": one row per shop and order day. Orders Shopee has paid out
-- use their real payout; the others are estimated with the fee shares of the
-- margins in use (fee_known = false: the shop has none yet). `ads` is the shop's
-- ads spend of the day.
CREATE FUNCTION public.shopee_business_days(p_shop_ids uuid[], p_from date, p_to date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' SET enable_nestloop = off SET jit = off AS $$
  WITH rate AS (
    SELECT i.shop_id, t.net / t.gross AS net, i.affiliate_fee / t.gross AS affiliate, i.seller_voucher / t.gross AS voucher, i.shipping_cost / t.gross AS shipping
    FROM (SELECT public.shopee_margin_import_in_use(s.id) AS id FROM unnest(p_shop_ids) AS s(id)) u
    JOIN public.shopee_margin_imports i ON i.id = u.id
    JOIN (SELECT m.import_id, sum(m.net_revenue)::numeric AS net, NULLIF(sum(m.gross_value), 0)::numeric AS gross FROM public.shopee_product_margins m GROUP BY 1) t ON t.import_id = i.id
  ), fact AS (
    SELECT * FROM public.shopee_product_sales_facts f WHERE f.shop_id = ANY (p_shop_ids) AND f.report_date BETWEEN p_from - 2 AND p_to + 2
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
           COALESCE(sum(COALESCE(a.unit_cost, b.unit_cost) * CASE WHEN f.is_free_gift THEN f.quantity ELSE f.valid_quantity END) FILTER (WHERE f.is_valid_for_sales), 0) AS cost,
           COALESCE(sum(f.valid_amount) FILTER (WHERE a.unit_cost IS NULL AND b.unit_cost IS NULL), 0) AS no_cost,
           count(DISTINCT f.provider_order_id) FILTER (WHERE f.is_cancelled) AS cancelled_orders,
           COALESCE(sum(f.gross_amount) FILTER (WHERE f.is_cancelled AND NOT f.is_free_gift), 0) AS cancelled
    FROM fact f
    LEFT JOIN fee ON fee.shop_id = f.shop_id AND fee.provider_order_id = f.provider_order_id
    LEFT JOIN public.shopee_model_skus k ON k.provider_item_id = f.provider_item_id AND k.provider_model_id = COALESCE(f.provider_model_id, '0')
    LEFT JOIN public.shopee_sku_costs a ON a.sku = COALESCE(k.sku, NULLIF(lower(btrim(f.model_sku)), ''), f.provider_item_id || '/' || COALESCE(f.provider_model_id, '0'))
    LEFT JOIN public.shopee_sku_costs b ON b.sku = lower(btrim(f.model_sku))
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

REVOKE EXECUTE ON FUNCTION public.shopee_business_days(uuid[], date, date), public.shopee_margin_import_in_use(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shopee_business_days(uuid[], date, date), public.shopee_margin_import_in_use(uuid, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.save_shopee_order_fees(uuid, jsonb), public.save_shopee_sku_costs(jsonb, jsonb, text, uuid), public.refresh_shopee_fee_margins(uuid, date),
  public.shopee_latest_margins(uuid[], text), public.shopee_missing_sku_costs(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_shopee_order_fees(uuid, jsonb), public.save_shopee_sku_costs(jsonb, jsonb, text, uuid), public.refresh_shopee_fee_margins(uuid, date),
  public.shopee_latest_margins(uuid[], text), public.shopee_missing_sku_costs(uuid[]) TO service_role;

-- claim_next_sync_job: same as 00086, + 'order_fees_read' in the allowed types.
CREATE OR REPLACE FUNCTION public.claim_next_sync_job(
  p_worker_id        text,
  p_max_running      integer DEFAULT 1,
  p_sync_types       text[] DEFAULT NULL,
  p_shop_ids         uuid[] DEFAULT NULL,
  p_max_per_shop     integer DEFAULT 1,
  p_max_running_ads  integer DEFAULT NULL
)
RETURNS SETOF public.channel_sync_jobs
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_job public.channel_sync_jobs;
  v_ads_full boolean := false;
BEGIN
  IF p_worker_id IS NULL OR length(p_worker_id) = 0 THEN
    RAISE EXCEPTION 'worker id required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('channel_sync_jobs.claim'));

  IF (SELECT count(*) FROM public.channel_sync_jobs WHERE status = 'running') >= GREATEST(p_max_running, 1) THEN
    RETURN;
  END IF;
  -- ADS-2: bounded Ads API concurrency across all shops
  IF p_max_running_ads IS NOT NULL THEN
    v_ads_full := (SELECT count(*) FROM public.channel_sync_jobs WHERE status = 'running' AND sync_type LIKE 'ads\_%') >= GREATEST(p_max_running_ads, 1);
  END IF;

  SELECT j.* INTO v_job
  FROM public.channel_sync_jobs j
  JOIN public.shops s ON s.id = j.shop_id
  LEFT JOIN public.channel_shop_sync_controls c ON c.shop_id = j.shop_id
  LEFT JOIN public.channel_sync_shop_turns t ON t.shop_id = j.shop_id
  WHERE j.status IN ('pending', 'retry')
    AND (j.next_attempt_at IS NULL OR j.next_attempt_at <= now())
    AND s.is_active
    AND j.sync_type IN ('ads_campaign_read','ads_campaign_performance_read','ads_shop_performance_read','ads_shop_hourly_read','ads_campaign_hourly_read','ads_product_enrichment_read','product_sales_facts_read','product_extra_info_read','order_fees_read')
    AND (j.priority <= 5 OR (SELECT count(*) FROM public.channel_sync_jobs bg WHERE bg.status = 'running' AND bg.priority > 5) < 1)
    AND (p_sync_types IS NULL OR j.sync_type = ANY (p_sync_types))
    AND (p_shop_ids IS NULL OR j.shop_id = ANY (p_shop_ids))
    AND NOT (v_ads_full AND j.sync_type LIKE 'ads\_%')
    AND (j.mode = 'manual' OR c.shop_id IS NULL OR (c.sync_enabled AND (c.paused_until IS NULL OR c.paused_until <= now())))
    AND NOT EXISTS (
      SELECT 1 FROM public.channel_sync_jobs r
      WHERE r.shop_id = j.shop_id AND r.sync_type = j.sync_type AND r.status = 'running'
    )
    AND (p_max_per_shop IS NULL
         OR (SELECT count(*) FROM public.channel_sync_jobs r WHERE r.shop_id = j.shop_id AND r.status = 'running') < GREATEST(p_max_per_shop, 1))
  ORDER BY CASE WHEN j.priority <= 3 THEN 0 WHEN j.priority <= 5 THEN 1 ELSE 2 END,
    CASE WHEN j.priority <= 5 THEN t.last_live_claim_at ELSE t.last_background_claim_at END ASC NULLS FIRST,
    j.priority ASC, COALESCE(j.next_attempt_at, j.created_at) ASC, j.created_at ASC, j.id
  LIMIT 1
  FOR UPDATE OF j SKIP LOCKED;

  IF v_job.id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.channel_sync_jobs
  SET status = 'running',
      locked_at = now(),
      lock_owner = p_worker_id,
      started_at = COALESCE(started_at, now()),
      attempt_count = attempt_count + 1,
      next_attempt_at = NULL
  WHERE id = v_job.id
  RETURNING * INTO v_job;

  INSERT INTO public.channel_sync_shop_turns (shop_id, last_live_claim_at, last_background_claim_at)
  VALUES (v_job.shop_id, CASE WHEN v_job.priority <= 5 THEN now() END, CASE WHEN v_job.priority > 5 THEN now() END)
  ON CONFLICT (shop_id) DO UPDATE SET
    last_live_claim_at = CASE WHEN v_job.priority <= 5 THEN now() ELSE channel_sync_shop_turns.last_live_claim_at END,
    last_background_claim_at = CASE WHEN v_job.priority > 5 THEN now() ELSE channel_sync_shop_turns.last_background_claim_at END;
  RETURN NEXT v_job;
END;
$$;


COMMIT;
