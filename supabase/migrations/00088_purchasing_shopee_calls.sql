-- Additive manual test feature. No schedule, customer fields, or historical deletion.
BEGIN;
CREATE TABLE public.purchasing_shopee_call_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  status text NOT NULL DEFAULT 'scanning' CHECK (status IN ('scanning','verifying','ready','sending','sent','empty','failed','uncertain','cancelled')),
  progress jsonb NOT NULL DEFAULT '{}'::jsonb,
  lines jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(lines)='array'),
  report_text text NOT NULL DEFAULT '',
  group_id text,
  error_code text,
  lease_id uuid,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE UNIQUE INDEX purchasing_shopee_call_one_active ON public.purchasing_shopee_call_runs ((true))
 WHERE status IN ('scanning','verifying','ready','sending','uncertain');
CREATE TABLE public.purchasing_shopee_call_ledger (
  line_key text PRIMARY KEY,
  quantity_sent integer NOT NULL CHECK (quantity_sent>0),
  last_run_id uuid NOT NULL REFERENCES public.purchasing_shopee_call_runs(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.purchasing_shopee_call_messages (
  run_id uuid NOT NULL REFERENCES public.purchasing_shopee_call_runs(id),
  part integer NOT NULL CHECK (part>=0),
  text text NOT NULL CHECK (length(text)<=1900),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','uncertain')),
  provider_message_id text,
  error_code text,
  sent_at timestamptz,
  PRIMARY KEY(run_id,part)
);
ALTER TABLE public.purchasing_shopee_call_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchasing_shopee_call_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchasing_shopee_call_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.purchasing_shopee_call_runs,public.purchasing_shopee_call_ledger,public.purchasing_shopee_call_messages FROM anon,authenticated;
GRANT ALL ON public.purchasing_shopee_call_runs,public.purchasing_shopee_call_ledger,public.purchasing_shopee_call_messages TO service_role;

CREATE FUNCTION public.finish_purchasing_shopee_call(p_run_id uuid,p_lease_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.purchasing_shopee_call_runs; item jsonb;
BEGIN
 SELECT * INTO r FROM public.purchasing_shopee_call_runs WHERE id=p_run_id FOR UPDATE;
 IF r.status='sent' THEN RETURN true; END IF;
 IF r.status<>'sending' OR r.lease_id IS DISTINCT FROM p_lease_id OR r.lease_until<now() THEN RAISE EXCEPTION 'call_lease_lost'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.purchasing_shopee_call_messages WHERE run_id=p_run_id)
 OR EXISTS(SELECT 1 FROM public.purchasing_shopee_call_messages WHERE run_id=p_run_id AND status<>'sent') THEN RETURN false; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(r.lines) LOOP
  INSERT INTO public.purchasing_shopee_call_ledger(line_key,quantity_sent,last_run_id)
  VALUES(item->>'key',(item->>'quantity')::integer,p_run_id)
  ON CONFLICT(line_key) DO UPDATE SET quantity_sent=purchasing_shopee_call_ledger.quantity_sent+excluded.quantity_sent,last_run_id=p_run_id,updated_at=now();
 END LOOP;
 UPDATE public.purchasing_shopee_call_runs SET status='sent',sent_at=now(),updated_at=now(),lease_id=NULL,lease_until=NULL WHERE id=p_run_id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.finish_purchasing_shopee_call(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_purchasing_shopee_call(uuid,uuid) TO service_role;
COMMIT;
