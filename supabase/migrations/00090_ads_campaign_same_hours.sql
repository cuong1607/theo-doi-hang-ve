-- ============================================================
-- ADS-ALERTS-1: today vs yesterday at the SAME completed hours, per campaign.
--
-- Read only. One new function, no table / index / data change:
--   ads_dashboard_campaign_same_hours — one row per campaign that has hourly
--   rows today. ~20k hourly rows are summed in the database instead of being
--   sent to the page.
--
-- cutoff_hour (per shop) = the first hour NOT compared:
--   the hour of the shop's latest hourly write today (at most the current
--   hour). At 15:05 with the last read at 14:50, hour 14 is still partial in
--   the database → cutoff 14, hours 00–13 are compared. 10 minutes are taken
--   off the write time: a read right after HH:00 may miss HH-1's last clicks.
-- today_hours / yesterday_hours = hourly rows found below the cutoff; the
-- caller compares only when both equal cutoff_hour (a gap is never a 0).
--
-- Served by idx_shopee_ads_chp_shop_date (shop_id, report_date).
-- ============================================================
CREATE FUNCTION public.ads_dashboard_campaign_same_hours(p_shop_ids uuid[], p_today date, p_current_hour integer, p_timezone text)
RETURNS TABLE (
  campaign_id uuid, cutoff_hour integer, today_hours integer, yesterday_hours integer,
  -- everything Shopee reported today, the running hour included (for "share of the daily budget")
  today_expense numeric,
  t_expense numeric, t_impression bigint, t_clicks bigint, t_direct_order bigint, t_broad_order bigint,
  t_direct_gmv numeric, t_broad_gmv numeric, t_broad_item_sold bigint,
  y_expense numeric, y_impression bigint, y_clicks bigint, y_direct_order bigint, y_broad_order bigint,
  y_direct_gmv numeric, y_broad_gmv numeric, y_broad_item_sold bigint
)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH cut AS (
    SELECT f.shop_id,
           LEAST(p_current_hour, EXTRACT(hour FROM (max(f.last_synced_at) - interval '10 minutes') AT TIME ZONE p_timezone)::integer) AS h
    FROM public.shopee_ads_campaign_hourly_performance f
    WHERE f.shop_id = ANY (p_shop_ids) AND f.report_date = p_today
    GROUP BY f.shop_id
    HAVING ((max(f.last_synced_at) - interval '10 minutes') AT TIME ZONE p_timezone)::date = p_today
  ), r AS (
    SELECT f.*, cut.h,
           f.report_date = p_today AS is_today,
           f.report_hour < cut.h   AS done
    FROM public.shopee_ads_campaign_hourly_performance f
    JOIN cut ON cut.shop_id = f.shop_id
    WHERE f.shop_id = ANY (p_shop_ids) AND f.report_date IN (p_today, p_today - 1)
  )
  SELECT r.campaign_id, r.h,
         count(*) FILTER (WHERE r.is_today AND r.done)::integer,
         count(*) FILTER (WHERE NOT r.is_today AND r.done)::integer,
         COALESCE(sum(r.expense) FILTER (WHERE r.is_today), 0),
         COALESCE(sum(r.expense)         FILTER (WHERE r.is_today AND r.done), 0),
         COALESCE(sum(r.impression)      FILTER (WHERE r.is_today AND r.done), 0)::bigint,
         COALESCE(sum(r.clicks)          FILTER (WHERE r.is_today AND r.done), 0)::bigint,
         COALESCE(sum(r.direct_order)    FILTER (WHERE r.is_today AND r.done), 0)::bigint,
         COALESCE(sum(r.broad_order)     FILTER (WHERE r.is_today AND r.done), 0)::bigint,
         COALESCE(sum(r.direct_gmv)      FILTER (WHERE r.is_today AND r.done), 0),
         COALESCE(sum(r.broad_gmv)       FILTER (WHERE r.is_today AND r.done), 0),
         COALESCE(sum(r.broad_item_sold) FILTER (WHERE r.is_today AND r.done), 0)::bigint,
         COALESCE(sum(r.expense)         FILTER (WHERE NOT r.is_today AND r.done), 0),
         COALESCE(sum(r.impression)      FILTER (WHERE NOT r.is_today AND r.done), 0)::bigint,
         COALESCE(sum(r.clicks)          FILTER (WHERE NOT r.is_today AND r.done), 0)::bigint,
         COALESCE(sum(r.direct_order)    FILTER (WHERE NOT r.is_today AND r.done), 0)::bigint,
         COALESCE(sum(r.broad_order)     FILTER (WHERE NOT r.is_today AND r.done), 0)::bigint,
         COALESCE(sum(r.direct_gmv)      FILTER (WHERE NOT r.is_today AND r.done), 0),
         COALESCE(sum(r.broad_gmv)       FILTER (WHERE NOT r.is_today AND r.done), 0),
         COALESCE(sum(r.broad_item_sold) FILTER (WHERE NOT r.is_today AND r.done), 0)::bigint
  FROM r
  GROUP BY r.campaign_id, r.h
  HAVING bool_or(r.is_today);
$$;

REVOKE EXECUTE ON FUNCTION public.ads_dashboard_campaign_same_hours(uuid[], date, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ads_dashboard_campaign_same_hours(uuid[], date, integer, text) TO service_role;
