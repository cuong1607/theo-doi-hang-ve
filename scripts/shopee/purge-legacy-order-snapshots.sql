-- OPTIONAL, DESTRUCTIVE, NOT a deployment migration. Never run automatically.
-- Preview without customer contents:
SELECT entity_type, api_name, count(*) AS rows_to_delete
FROM public.channel_api_snapshots
WHERE entity_type IN ('order','escrow','return','return_logistics','income','payout')
GROUP BY entity_type, api_name ORDER BY entity_type, api_name;
SELECT sync_type, count(*) AS logs_to_delete FROM public.channel_sync_logs
WHERE sync_type IN ('order','escrow','return','return_logistics','failed_delivery','income','payout') GROUP BY sync_type;

-- After reviewing the preview and explicitly approving retention/deletion,
-- set app.confirm_legacy_snapshot_purge = 'yes' IN THIS SESSION and run below.
BEGIN;
DO $$ BEGIN
  IF current_setting('app.confirm_legacy_snapshot_purge', true) IS DISTINCT FROM 'yes' THEN
    RAISE EXCEPTION 'Deletion not confirmed; preview and approve the scope first';
  END IF;
END $$;
DELETE FROM public.channel_api_snapshots
WHERE entity_type IN ('order','escrow','return','return_logistics','income','payout');
DELETE FROM public.channel_sync_logs
WHERE sync_type IN ('order','escrow','return','return_logistics','failed_delivery','income','payout');
COMMIT;
