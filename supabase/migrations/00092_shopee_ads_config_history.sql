-- ============================================================
-- SHOPEE-ADS-CFG-1: history of the campaign configuration values that the
-- read-only sync observes (daily budget, ROAS target, status).
--
-- Why: the weekly rules need "when was this campaign last changed?" so a
-- campaign that changed less than 7 days ago is left alone (Shopee re-learns
-- after every ROAS change), and so an unplanned change (a pause by staff) is
-- visible.
--
-- Rows are written by a trigger when the sync worker updates a campaign row.
-- `changed_at` is when the SYNC NOTICED the change, not when the seller made
-- it (the real time can be earlier, up to one sync interval).
--
-- Nothing here writes to Shopee. Ads jobs remain ads_*_read.
-- ============================================================

CREATE TABLE public.shopee_ads_campaign_config_history (
  id                    bigint        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_id               uuid          NOT NULL,
  campaign_id           uuid          NOT NULL,
  provider_campaign_id  text          NOT NULL,
  field                 text          NOT NULL CHECK (field IN ('daily_budget', 'roas_target', 'provider_status')),
  old_value             text,
  new_value             text,
  changed_at            timestamptz   NOT NULL DEFAULT now(),
  FOREIGN KEY (campaign_id, shop_id) REFERENCES public.shopee_ads_campaigns (id, shop_id) ON DELETE CASCADE
);
CREATE INDEX idx_shopee_ads_config_history_campaign ON public.shopee_ads_campaign_config_history (campaign_id, changed_at DESC);
CREATE INDEX idx_shopee_ads_config_history_shop     ON public.shopee_ads_campaign_config_history (shop_id, changed_at DESC);

CREATE OR REPLACE FUNCTION public.shopee_ads_campaign_config_logged()
RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- first sight is not a change (same rule as status_changed_at)
  IF NEW.daily_budget IS DISTINCT FROM OLD.daily_budget THEN
    INSERT INTO public.shopee_ads_campaign_config_history (shop_id, campaign_id, provider_campaign_id, field, old_value, new_value)
    VALUES (NEW.shop_id, NEW.id, NEW.provider_campaign_id, 'daily_budget', OLD.daily_budget::text, NEW.daily_budget::text);
  END IF;
  IF NEW.roas_target IS DISTINCT FROM OLD.roas_target THEN
    INSERT INTO public.shopee_ads_campaign_config_history (shop_id, campaign_id, provider_campaign_id, field, old_value, new_value)
    VALUES (NEW.shop_id, NEW.id, NEW.provider_campaign_id, 'roas_target', OLD.roas_target::text, NEW.roas_target::text);
  END IF;
  IF NEW.provider_status IS DISTINCT FROM OLD.provider_status THEN
    INSERT INTO public.shopee_ads_campaign_config_history (shop_id, campaign_id, provider_campaign_id, field, old_value, new_value)
    VALUES (NEW.shop_id, NEW.id, NEW.provider_campaign_id, 'provider_status', OLD.provider_status, NEW.provider_status);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER shopee_ads_campaign_config_logged AFTER UPDATE ON public.shopee_ads_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.shopee_ads_campaign_config_logged();

-- same access model as every Ads table: active users read, only the service role writes
ALTER TABLE public.shopee_ads_campaign_config_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shopee_ads_campaign_config_history FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shopee_ads_campaign_config_history TO service_role;
GRANT SELECT ON public.shopee_ads_campaign_config_history TO authenticated;
CREATE POLICY active_users_select ON public.shopee_ads_campaign_config_history FOR SELECT TO authenticated USING (public.is_active_user());
