-- Isolated database only, after migrations 00088 and 00089. All fixtures roll back.
BEGIN;
INSERT INTO public.profiles(id) VALUES('11111111-1111-4111-8111-111111111111');
DO $$
DECLARE r uuid; d date; k text; q integer; lease uuid:='33333333-3333-4333-8333-333333333333';
BEGIN
 FOR d,k,q IN SELECT * FROM (VALUES(date '2035-01-01','0620',3),(date '2035-01-01','1130',2),(date '2035-01-02','0620',5)) AS cases(d,k,q) LOOP
  INSERT INTO public.purchasing_shopee_call_runs(created_by,status,call_date,source,schedule_slot,lease_id,lease_until,lines)
  VALUES('11111111-1111-4111-8111-111111111111','sending',d,'scheduled',k,lease,now()+interval '90 seconds',jsonb_build_array(jsonb_build_object('key','s:A:1:2','quantity',q))) RETURNING id INTO r;
  INSERT INTO public.purchasing_shopee_call_messages(run_id,part,text,status) VALUES(r,0,'test only','sent');
  IF NOT public.finish_purchasing_shopee_call(r,lease) THEN RAISE EXCEPTION 'run not completed'; END IF;
  PERFORM public.finish_purchasing_shopee_call(r,lease);
 END LOOP;
 IF (SELECT quantity_sent FROM public.purchasing_shopee_call_daily_ledger WHERE call_date='2035-01-01' AND line_key='s:A:1:2')<>5 THEN RAISE EXCEPTION 'same-day quantity wrong'; END IF;
 IF (SELECT quantity_sent FROM public.purchasing_shopee_call_daily_ledger WHERE call_date='2035-01-02' AND line_key='s:A:1:2')<>5 THEN RAISE EXCEPTION 'next-day quantity wrong'; END IF;
 BEGIN
  INSERT INTO public.purchasing_shopee_call_runs(created_by,call_date,source,schedule_slot) VALUES('11111111-1111-4111-8111-111111111111','2035-01-01','scheduled','0620');
  RAISE EXCEPTION 'duplicate scheduled slot allowed';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  INSERT INTO public.purchasing_shopee_call_runs(created_by,call_date,source,schedule_slot) VALUES('11111111-1111-4111-8111-111111111111','2035-01-01','scheduled','1400');
  RAISE EXCEPTION 'afternoon Cuu allowed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF has_table_privilege('authenticated','public.purchasing_shopee_call_daily_ledger','SELECT') THEN RAISE EXCEPTION 'daily ledger exposed'; END IF;
END $$;
ROLLBACK;
