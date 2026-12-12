BEGIN;
ALTER TABLE public.purchasing_shopee_call_runs
 ADD COLUMN call_date date,
 ADD COLUMN source text NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','scheduled')),
 ADD COLUMN schedule_slot text CHECK(schedule_slot IN ('0620','1130','1400','1445')),
 ADD COLUMN target_skus text[] NOT NULL DEFAULT ARRAY['tham_bali_to','tham_cuu_to']::text[]
 CHECK(cardinality(target_skus)>0 AND target_skus <@ ARRAY['tham_bali_to','tham_cuu_to']::text[]);
UPDATE public.purchasing_shopee_call_runs SET call_date=((created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')-interval '6 hours 20 minutes')::date;
ALTER TABLE public.purchasing_shopee_call_runs ALTER COLUMN call_date SET DEFAULT (((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')-interval '6 hours 20 minutes')::date);
ALTER TABLE public.purchasing_shopee_call_runs ALTER COLUMN call_date SET NOT NULL;
ALTER TABLE public.purchasing_shopee_call_runs ADD CONSTRAINT purchasing_call_scheduled_slot CHECK ((source='scheduled')=(schedule_slot IS NOT NULL));
ALTER TABLE public.purchasing_shopee_call_runs ADD CONSTRAINT purchasing_call_slot_skus CHECK (
 source='manual' OR
 (schedule_slot IN ('0620','1130') AND target_skus=ARRAY['tham_bali_to','tham_cuu_to']::text[]) OR
 (schedule_slot IN ('1400','1445') AND target_skus=ARRAY['tham_bali_to']::text[])
);
CREATE UNIQUE INDEX purchasing_call_slot_run_once ON public.purchasing_shopee_call_runs(call_date,schedule_slot) WHERE source='scheduled';

CREATE TABLE public.purchasing_shopee_call_daily_ledger (
 call_date date NOT NULL, line_key text NOT NULL, quantity_sent integer NOT NULL CHECK(quantity_sent>0),
 last_run_id uuid NOT NULL REFERENCES public.purchasing_shopee_call_runs(id), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(call_date,line_key)
);
-- Retain the lifetime ledger and backfill the new daily ledger from sent runs.
INSERT INTO public.purchasing_shopee_call_daily_ledger(call_date,line_key,quantity_sent,last_run_id)
SELECT r.call_date,l->>'key',sum((l->>'quantity')::integer)::integer,
 (array_agg(r.id ORDER BY r.sent_at DESC))[1]
FROM public.purchasing_shopee_call_runs r CROSS JOIN LATERAL jsonb_array_elements(r.lines) l
WHERE r.status='sent' GROUP BY r.call_date,l->>'key';

CREATE TABLE public.purchasing_shopee_call_schedule (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false,
 enabled_from_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date+1),
 owner_user_id uuid REFERENCES public.profiles(id), lease_id uuid, lease_until timestamptz,
 last_tick_at timestamptz,last_success_at timestamptz,last_error text,updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.purchasing_shopee_call_schedule(id) VALUES(true);
CREATE TABLE public.purchasing_shopee_call_slots (
 call_date date NOT NULL,slot_key text NOT NULL CHECK(slot_key IN ('0620','1130','1400','1445')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','completed','blocked','skipped')),
 run_id uuid UNIQUE REFERENCES public.purchasing_shopee_call_runs(id),
 failures integer NOT NULL DEFAULT 0,next_attempt_at timestamptz,last_error text,
 updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(call_date,slot_key)
);
ALTER TABLE public.purchasing_shopee_call_daily_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchasing_shopee_call_schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchasing_shopee_call_slots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.purchasing_shopee_call_daily_ledger,public.purchasing_shopee_call_schedule,public.purchasing_shopee_call_slots FROM anon,authenticated;
GRANT ALL ON public.purchasing_shopee_call_daily_ledger,public.purchasing_shopee_call_schedule,public.purchasing_shopee_call_slots TO service_role;

CREATE OR REPLACE FUNCTION public.finish_purchasing_shopee_call(p_run_id uuid,p_lease_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.purchasing_shopee_call_runs; item jsonb;
BEGIN
 SELECT * INTO r FROM public.purchasing_shopee_call_runs WHERE id=p_run_id FOR UPDATE;
 IF r.status='sent' THEN RETURN true; END IF;
 IF r.status<>'sending' OR r.lease_id IS DISTINCT FROM p_lease_id OR r.lease_until<now() THEN RAISE EXCEPTION 'call_lease_lost'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.purchasing_shopee_call_messages WHERE run_id=p_run_id)
 OR EXISTS(SELECT 1 FROM public.purchasing_shopee_call_messages WHERE run_id=p_run_id AND status<>'sent') THEN RETURN false; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(r.lines) LOOP
  INSERT INTO public.purchasing_shopee_call_daily_ledger(call_date,line_key,quantity_sent,last_run_id)
  VALUES(r.call_date,item->>'key',(item->>'quantity')::integer,p_run_id)
  ON CONFLICT(call_date,line_key) DO UPDATE SET quantity_sent=purchasing_shopee_call_daily_ledger.quantity_sent+excluded.quantity_sent,last_run_id=p_run_id,updated_at=now();
  INSERT INTO public.purchasing_shopee_call_ledger(line_key,quantity_sent,last_run_id)
  VALUES(item->>'key',(item->>'quantity')::integer,p_run_id)
  ON CONFLICT(line_key) DO UPDATE SET quantity_sent=purchasing_shopee_call_ledger.quantity_sent+excluded.quantity_sent,last_run_id=p_run_id,updated_at=now();
 END LOOP;
 UPDATE public.purchasing_shopee_call_runs SET status='sent',sent_at=now(),updated_at=now(),lease_id=NULL,lease_until=NULL WHERE id=p_run_id;
 RETURN true;
END $$;

-- Use the existing private scheduler origin and shared internal secret only
-- inside PostgreSQL. Neither value is returned to the client or tool logs.
CREATE FUNCTION public.purchasing_shopee_calls_cron_tick(p_probe boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_url text; v_secret text; v_id bigint; v_now timestamp;
BEGIN
 IF NOT p_probe THEN
  v_now:=now() AT TIME ZONE 'Asia/Ho_Chi_Minh';
  IF NOT EXISTS(SELECT 1 FROM public.purchasing_shopee_call_schedule WHERE id AND enabled AND enabled_from_date<=v_now::date) THEN RETURN 'not_due'; END IF;
  IF v_now::time<time '06:20' AND NOT EXISTS(SELECT 1 FROM public.purchasing_shopee_call_runs WHERE source='scheduled' AND status IN ('scanning','verifying','ready','sending','uncertain')) THEN RETURN 'not_due'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.purchasing_shopee_call_runs WHERE source='scheduled' AND status IN ('scanning','verifying','ready','sending','uncertain'))
  AND NOT EXISTS(
   SELECT 1 FROM (VALUES ('0620',time '06:20'),('1130',time '11:30'),('1400',time '14:00'),('1445',time '14:45')) AS planned(slot_key,at_time)
   LEFT JOIN public.purchasing_shopee_call_slots s ON s.call_date=v_now::date AND s.slot_key=planned.slot_key
   WHERE planned.at_time<=v_now::time AND (s.slot_key IS NULL OR s.status NOT IN ('completed','skipped'))
  ) THEN RETURN 'not_due'; END IF;
 END IF;
 SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name='shopee_sync_scheduler_url';
 SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name='shopee_sync_internal_secret';
 IF v_url IS NULL OR v_secret IS NULL OR v_url NOT LIKE 'https://%/api/internal/shopee/sync-scheduler' THEN RETURN 'not_configured'; END IF;
 v_url:=regexp_replace(v_url,'/api/internal/shopee/sync-scheduler$','/api/internal/purchasing/shopee-call');
 SELECT net.http_post(url:=v_url,body:=jsonb_build_object('probe',p_probe),headers:=jsonb_build_object('Authorization','Bearer '||v_secret,'Content-Type','application/json'),timeout_milliseconds:=10000) INTO v_id;
 RETURN 'requested:'||v_id;
END $$;
REVOKE ALL ON FUNCTION public.purchasing_shopee_calls_cron_tick(boolean) FROM PUBLIC,anon,authenticated,service_role;
SELECT cron.schedule('purchasing-shopee-calls','* * * * *','select public.purchasing_shopee_calls_cron_tick()');
COMMIT;
