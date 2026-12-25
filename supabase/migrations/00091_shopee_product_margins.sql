-- MARGIN-1: margin per Shopee product, from the Salework "Đơn hàng" export
-- (docs/shopee-product-margins.md). Totals per product only: no order number,
-- no buyer. Additive; read by /shopee/margins and /shopee/ads (admins).
BEGIN;

CREATE TABLE public.shopee_margin_imports (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id        uuid        NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  file_shop_name text        NOT NULL,
  period_from    date        NOT NULL,
  period_to      date        NOT NULL,
  orders_done    integer     NOT NULL CHECK (orders_done >= 0),
  orders_lost    integer     NOT NULL CHECK (orders_lost >= 0),
  orders_skipped integer     NOT NULL CHECK (orders_skipped >= 0),
  ad_top_up      bigint      NOT NULL,
  imported_by    uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  imported_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (period_from <= period_to)
);
CREATE INDEX idx_shopee_margin_imports_latest ON public.shopee_margin_imports (shop_id, imported_at DESC);

CREATE TABLE public.shopee_product_margins (
  import_id          uuid    NOT NULL REFERENCES public.shopee_margin_imports(id) ON DELETE CASCADE,
  provider_item_id   text    NOT NULL CHECK (provider_item_id ~ '^[0-9]{1,20}$'),
  product_name       text    NOT NULL,
  orders             integer NOT NULL CHECK (orders > 0),
  lost_orders        integer NOT NULL CHECK (lost_orders BETWEEN 0 AND orders),
  units              integer NOT NULL CHECK (units >= 0),
  gross_value        bigint  NOT NULL,
  -- gross_value with lost orders at their usual price (what ads revenue counts)
  placed_value       bigint  NOT NULL,
  net_revenue        bigint  NOT NULL,
  cost               bigint  NOT NULL,
  missing_cost_value bigint  NOT NULL,
  PRIMARY KEY (import_id, provider_item_id)
);

ALTER TABLE public.shopee_margin_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shopee_product_margins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shopee_margin_imports, public.shopee_product_margins FROM anon, authenticated;
GRANT ALL ON public.shopee_margin_imports, public.shopee_product_margins TO service_role;

-- One file = one transaction: an import is never stored half-way.
CREATE FUNCTION public.save_shopee_margin_import(p_shop_id uuid, p_import jsonb, p_products jsonb, p_user_id uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.shopee_margin_imports (shop_id, file_shop_name, period_from, period_to, orders_done, orders_lost, orders_skipped, ad_top_up, imported_by)
  VALUES (p_shop_id, p_import->>'shopName', (p_import->>'from')::date, (p_import->>'to')::date, (p_import->>'ordersDone')::integer,
          (p_import->>'ordersLost')::integer, (p_import->>'ordersSkipped')::integer, (p_import->>'adTopUp')::bigint, p_user_id)
  RETURNING id INTO v_id;
  INSERT INTO public.shopee_product_margins (import_id, provider_item_id, product_name, orders, lost_orders, units, gross_value, placed_value, net_revenue, cost, missing_cost_value)
  SELECT v_id, x."itemId", x.name, x.orders, x."lostOrders", x.units, x."grossValue", x."placedValue", x."netRevenue", x.cost, x."missingCostValue"
  FROM jsonb_to_recordset(p_products) AS x("itemId" text, name text, orders integer, "lostOrders" integer, units integer, "grossValue" bigint, "placedValue" bigint, "netRevenue" bigint, cost bigint, "missingCostValue" bigint);
  RETURN v_id;
END $$;

-- The newest upload of each shop, one row per shop (products as one jsonb: a
-- set-returning result would be cut at PostgREST's 1000 rows).
CREATE FUNCTION public.shopee_latest_margins(p_shop_ids uuid[])
RETURNS TABLE (shop_id uuid, file_shop_name text, period_from date, period_to date, orders_done integer, orders_lost integer, orders_skipped integer, ad_top_up bigint, imported_at timestamptz, products jsonb)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT i.shop_id, i.file_shop_name, i.period_from, i.period_to, i.orders_done, i.orders_lost, i.orders_skipped, i.ad_top_up, i.imported_at,
         COALESCE((SELECT jsonb_agg(jsonb_build_object('itemId', m.provider_item_id, 'name', m.product_name, 'orders', m.orders, 'lostOrders', m.lost_orders, 'units', m.units, 'grossValue', m.gross_value, 'placedValue', m.placed_value,
                                                       'netRevenue', m.net_revenue, 'cost', m.cost, 'missingCostValue', m.missing_cost_value)
                                    ORDER BY m.gross_value DESC, m.provider_item_id)
                   FROM public.shopee_product_margins m WHERE m.import_id = i.id), '[]'::jsonb)
  FROM unnest(p_shop_ids) AS s(id)
  CROSS JOIN LATERAL (SELECT * FROM public.shopee_margin_imports x WHERE x.shop_id = s.id ORDER BY x.imported_at DESC, x.id LIMIT 1) i
  ORDER BY i.shop_id;
$$;

REVOKE EXECUTE ON FUNCTION public.save_shopee_margin_import(uuid, jsonb, jsonb, uuid), public.shopee_latest_margins(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_shopee_margin_import(uuid, jsonb, jsonb, uuid), public.shopee_latest_margins(uuid[]) TO service_role;

COMMIT;
