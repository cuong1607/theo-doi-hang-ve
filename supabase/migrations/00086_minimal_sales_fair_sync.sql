-- Five-shop minimal sales sync. Deploy with the matching application release.
-- No tables or business rows are deleted. Legacy data cleanup is a separate operation.
BEGIN;
ALTER TABLE public.product_analytics_shop_settings ADD COLUMN sales_hot_watermark_at timestamptz;

CREATE FUNCTION public.advance_product_sales_watermark(p_shop_id uuid, p_until timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_until IS NULL OR p_until > now() + interval '1 minute' THEN
    RAISE EXCEPTION 'Invalid sales watermark';
  END IF;
  INSERT INTO public.product_analytics_shop_settings (shop_id, sales_hot_watermark_at)
  VALUES (p_shop_id, p_until)
  ON CONFLICT (shop_id) DO UPDATE
  SET sales_hot_watermark_at = GREATEST(product_analytics_shop_settings.sales_hot_watermark_at, EXCLUDED.sales_hot_watermark_at);
END;
$$;
REVOKE ALL ON FUNCTION public.advance_product_sales_watermark(uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.advance_product_sales_watermark(uuid,timestamptz) TO service_role;

-- A long outage must not leave an old backfill marker claiming continuous coverage.
UPDATE public.product_analytics_shop_settings SET sales_backfill_done_at = NULL, last_sales_backfill_slot_at = NULL
WHERE sales_backfill_done_at IS NOT NULL
AND (last_sales_hot_slot_at IS NULL OR last_sales_hot_slot_at < now() - interval '8 days');

CREATE TABLE public.channel_sync_shop_turns (
  shop_id uuid PRIMARY KEY REFERENCES public.shops(id) ON DELETE CASCADE,
  last_live_claim_at timestamptz,
  last_background_claim_at timestamptz
);
ALTER TABLE public.channel_sync_shop_turns ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.channel_sync_shop_turns FROM anon, authenticated;
GRANT ALL ON public.channel_sync_shop_turns TO service_role;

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
    AND j.sync_type IN ('ads_campaign_read','ads_campaign_performance_read','ads_shop_performance_read','ads_shop_hourly_read','ads_campaign_hourly_read','ads_product_enrichment_read','product_sales_facts_read','product_extra_info_read')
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
-- Old HOT checkpoints may still carry a 48-hour scan / yesterday's Ads scope.
-- Release deployment pauses the scheduler and drains running workers first.
UPDATE public.channel_sync_jobs SET status = 'cancelled', finished_at = now(), lock_owner = NULL, locked_at = NULL
WHERE status IN ('pending','running','retry') AND (
  sync_type = 'product_sales_facts_read'
  OR (sync_type LIKE 'ads\_%' AND lane = 'ads_hot')
);
UPDATE public.product_analytics_shop_settings SET last_sales_hot_slot_at = NULL;
UPDATE public.shopee_ads_shop_settings SET last_hot_shop_slot_at = NULL, last_hot_campaign_slot_at = NULL, last_hot_hourly_slot_at = NULL;

-- A stale deployment / environment toggle cannot restart retired jobs.
CREATE FUNCTION public.reject_legacy_sync_job() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status IN ('pending','running','retry') AND NEW.sync_type IN
    ('order','product','escrow','return','return_logistics','failed_delivery','income','payout') THEN
    RAISE EXCEPTION 'legacy_module_disabled';
  END IF;
  RETURN NEW;
END;
$$;
UPDATE public.channel_sync_jobs SET status = 'cancelled', finished_at = now(), lock_owner = NULL, locked_at = NULL
WHERE sync_type IN ('order','product','escrow','return','return_logistics','failed_delivery','income','payout')
AND status IN ('pending','running','retry');
CREATE TRIGGER reject_legacy_sync_job BEFORE INSERT OR UPDATE OF status ON public.channel_sync_jobs
FOR EACH ROW EXECUTE FUNCTION public.reject_legacy_sync_job();
UPDATE public.channel_sync_jobs SET priority = 3
WHERE sync_type = 'product_sales_facts_read' AND lane = 'pa_hot' AND status IN ('pending','retry');

-- No raw order responses may be written, including by retired code / diagnostics.
CREATE FUNCTION public.reject_raw_order_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.entity_type = 'order' OR NEW.api_name LIKE '%order/get_order_%' OR NEW.api_name LIKE '%order.get_order_%' THEN
    RAISE EXCEPTION 'raw_order_snapshot_disabled';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER reject_raw_order_snapshot BEFORE INSERT OR UPDATE ON public.channel_api_snapshots
FOR EACH ROW EXECUTE FUNCTION public.reject_raw_order_snapshot();

-- Stop automatic COGS work on accounting writes; preserve receipt/invoice data.
ALTER TABLE public.cost_settings DISABLE TRIGGER cost_default_vat_change;
ALTER TABLE public.receipt_items DISABLE TRIGGER cost_receipt_items_insert;
ALTER TABLE public.receipt_items DISABLE TRIGGER cost_receipt_items_update;
ALTER TABLE public.receipt_items DISABLE TRIGGER cost_receipt_items_delete;
ALTER TABLE public.receipts DISABLE TRIGGER cost_receipt_date_change;
ALTER TABLE public.invoice_receipt_days DISABLE TRIGGER cost_invoice_days_insert;
ALTER TABLE public.invoice_receipt_days DISABLE TRIGGER cost_invoice_days_delete;
ALTER TABLE public.invoices DISABLE TRIGGER cost_invoice_vat_change;
ALTER TABLE public.suppliers DISABLE TRIGGER cost_supplier_type_change;
ALTER TABLE public.shopee_product_sales_facts ADD COLUMN model_sku text, ADD COLUMN model_name text;
CREATE OR REPLACE FUNCTION public.upsert_shopee_product_sales_facts(p_shop_id uuid, p_rows jsonb)
RETURNS TABLE (inserted integer, updated integer, skipped_stale integer, products_created integer)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_ins integer := 0;
  v_upd integer := 0;
  v_total integer := 0;
  v_prod integer := 0;
BEGIN
  IF jsonb_typeof(p_rows) <> 'array' THEN RAISE EXCEPTION 'p_rows must be an array'; END IF;
  v_total := jsonb_array_length(p_rows);

  WITH src AS (
    SELECT r.*
    FROM jsonb_to_recordset(p_rows) AS r(
      provider_order_id text, provider_line_item_id text, provider_order_item_id text,
      provider_item_id text, provider_model_id text, order_status text, status_class text,
      is_cancelled boolean, is_completed boolean, is_valid_for_sales boolean,
      order_created_at timestamptz, order_updated_at timestamptz, paid_at timestamptz,
      quantity integer, cancelled_qty integer, returned_qty integer,
      unit_original_price numeric, unit_discounted_price numeric, currency text,
      promotion_type text, is_free_gift boolean, source_updated_at timestamptz,
      item_name text, item_sku text, image_url text, model_sku text, model_name text)
  ), up AS (
    INSERT INTO public.shopee_product_sales_facts AS t (
      shop_id, provider_order_id, provider_line_item_id, provider_order_item_id, provider_item_id, provider_model_id, model_sku, model_name,
      order_status, status_class, is_cancelled, is_completed, is_valid_for_sales,
      order_created_at, order_updated_at, paid_at, report_date,
      quantity, cancelled_qty, returned_qty, unit_original_price, unit_discounted_price, gross_amount,
      currency, promotion_type, is_free_gift, valid_quantity, valid_amount, source_updated_at)
    SELECT p_shop_id, s.provider_order_id, s.provider_line_item_id, s.provider_order_item_id, s.provider_item_id, s.provider_model_id, s.model_sku, s.model_name,
           s.order_status, s.status_class, s.is_cancelled, s.is_completed, s.is_valid_for_sales,
           s.order_created_at, s.order_updated_at, s.paid_at, (s.order_created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
           s.quantity, COALESCE(s.cancelled_qty, 0), COALESCE(s.returned_qty, 0), s.unit_original_price, s.unit_discounted_price,
           s.unit_discounted_price * s.quantity,
           s.currency, s.promotion_type, COALESCE(s.is_free_gift, false),
           CASE WHEN s.is_valid_for_sales AND NOT COALESCE(s.is_free_gift, false) THEN GREATEST(s.quantity - COALESCE(s.cancelled_qty, 0), 0) ELSE 0 END,
           CASE WHEN s.is_valid_for_sales AND NOT COALESCE(s.is_free_gift, false) THEN COALESCE(s.unit_discounted_price, 0) * GREATEST(s.quantity - COALESCE(s.cancelled_qty, 0), 0) ELSE 0 END,
           s.source_updated_at
    FROM src s
    ON CONFLICT (shop_id, provider_order_id, provider_line_item_id) DO UPDATE
      SET provider_order_item_id = EXCLUDED.provider_order_item_id, model_sku = EXCLUDED.model_sku, model_name = EXCLUDED.model_name,
          provider_item_id = EXCLUDED.provider_item_id, provider_model_id = EXCLUDED.provider_model_id,
          order_status = EXCLUDED.order_status, status_class = EXCLUDED.status_class,
          is_cancelled = EXCLUDED.is_cancelled, is_completed = EXCLUDED.is_completed, is_valid_for_sales = EXCLUDED.is_valid_for_sales,
          order_created_at = EXCLUDED.order_created_at, order_updated_at = EXCLUDED.order_updated_at, paid_at = EXCLUDED.paid_at,
          report_date = EXCLUDED.report_date, quantity = EXCLUDED.quantity, cancelled_qty = EXCLUDED.cancelled_qty, returned_qty = EXCLUDED.returned_qty,
          unit_original_price = EXCLUDED.unit_original_price, unit_discounted_price = EXCLUDED.unit_discounted_price, gross_amount = EXCLUDED.gross_amount,
          currency = EXCLUDED.currency, promotion_type = EXCLUDED.promotion_type, is_free_gift = EXCLUDED.is_free_gift,
          valid_quantity = EXCLUDED.valid_quantity, valid_amount = EXCLUDED.valid_amount, source_updated_at = EXCLUDED.source_updated_at
      WHERE EXCLUDED.source_updated_at >= t.source_updated_at
        AND (t.order_status, t.order_updated_at, t.quantity, t.cancelled_qty, t.returned_qty, t.unit_discounted_price, t.unit_original_price, t.status_class, t.is_free_gift, t.provider_model_id, t.model_sku, t.model_name)
            IS DISTINCT FROM (EXCLUDED.order_status, EXCLUDED.order_updated_at, EXCLUDED.quantity, EXCLUDED.cancelled_qty, EXCLUDED.returned_qty, EXCLUDED.unit_discounted_price, EXCLUDED.unit_original_price, EXCLUDED.status_class, EXCLUDED.is_free_gift, EXCLUDED.provider_model_id, EXCLUDED.model_sku, EXCLUDED.model_name)
    RETURNING (xmax = 0) AS was_insert
  )
  SELECT count(*) FILTER (WHERE was_insert), count(*) FILTER (WHERE NOT was_insert) INTO v_ins, v_upd FROM up;

  -- identity of sold items (order-line metadata only fills what Ads enrichment has not)
  WITH items AS (
    SELECT DISTINCT ON (r.provider_item_id) r.provider_item_id, NULLIF(btrim(r.item_name), '') AS item_name, NULLIF(btrim(r.item_sku), '') AS item_sku,
           CASE WHEN r.image_url ~ '^https://[a-z0-9.-]+/file/[A-Za-z0-9_-]+$' THEN r.image_url END AS image_url, r.source_updated_at
    FROM jsonb_to_recordset(p_rows) AS r(provider_item_id text, item_name text, item_sku text, image_url text, source_updated_at timestamptz)
    ORDER BY r.provider_item_id, r.source_updated_at DESC
  ), ins AS (
    INSERT INTO public.shopee_products AS p (shop_id, provider_item_id, name, sku, image_url, metadata_source, metadata_updated_at, first_seen_source)
    SELECT p_shop_id, i.provider_item_id, i.item_name, i.item_sku, i.image_url, 'order_line', i.source_updated_at, 'order_line' FROM items i
    ON CONFLICT (shop_id, provider_item_id) DO UPDATE
      SET name = COALESCE(EXCLUDED.name, p.name), sku = COALESCE(EXCLUDED.sku, p.sku), image_url = COALESCE(EXCLUDED.image_url, p.image_url),
          metadata_source = 'order_line', metadata_updated_at = EXCLUDED.metadata_updated_at
      WHERE (p.metadata_source IS NULL OR (p.metadata_source = 'order_line' AND p.metadata_updated_at <= EXCLUDED.metadata_updated_at))
        AND (p.name, p.sku, p.image_url) IS DISTINCT FROM (COALESCE(EXCLUDED.name, p.name), COALESCE(EXCLUDED.sku, p.sku), COALESCE(EXCLUDED.image_url, p.image_url))
    RETURNING (xmax = 0) AS was_insert
  )
  SELECT count(*) FILTER (WHERE was_insert) INTO v_prod FROM ins;

  RETURN QUERY SELECT v_ins, v_upd, v_total - v_ins - v_upd, v_prod;
END;
$$;
CREATE OR REPLACE FUNCTION public.product_analytics_freshness(p_shop_ids uuid[])
RETURNS TABLE (shop_id uuid, sales_enabled boolean, extra_info_enabled boolean, sales_last_success_at timestamptz, sales_backfill_done_at timestamptz,
               sales_active_jobs integer, fact_lines bigint, first_report_date date, last_report_date date, last_order_created_at timestamptz,
               extra_info_last_captured_at timestamptz, products integer)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT s.id,
         COALESCE(x.sales_sync_enabled, false), COALESCE(x.extra_info_enabled, false),
         x.sales_hot_watermark_at,
         x.sales_backfill_done_at,
         (SELECT count(*) FROM public.channel_sync_jobs j WHERE j.shop_id = s.id AND j.sync_type = 'product_sales_facts_read' AND j.status IN ('pending', 'running', 'retry'))::integer,
         (SELECT count(*) FROM public.shopee_product_sales_facts f WHERE f.shop_id = s.id),
         (SELECT min(f.report_date) FROM public.shopee_product_sales_facts f WHERE f.shop_id = s.id),
         (SELECT max(f.report_date) FROM public.shopee_product_sales_facts f WHERE f.shop_id = s.id),
         (SELECT max(f.order_created_at) FROM public.shopee_product_sales_facts f WHERE f.shop_id = s.id),
         (SELECT max(e.captured_at) FROM public.shopee_product_extra_snapshots e WHERE e.shop_id = s.id),
         (SELECT count(*) FROM public.shopee_products p WHERE p.shop_id = s.id)::integer
  FROM unnest(p_shop_ids) AS s(id)
  LEFT JOIN public.product_analytics_shop_settings x ON x.shop_id = s.id;
$$;
REVOKE ALL ON FUNCTION public.product_analytics_freshness(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.product_analytics_freshness(uuid[]) TO service_role;
COMMIT;
