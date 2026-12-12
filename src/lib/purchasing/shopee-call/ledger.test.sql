-- Run only against an isolated database after migration 00088. Fixtures roll back.
BEGIN;
INSERT INTO public.profiles(id) VALUES('11111111-1111-4111-8111-111111111111');
INSERT INTO public.purchasing_shopee_call_runs(id,created_by,status,lease_id,lease_until,lines)
VALUES('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','sending','33333333-3333-4333-8333-333333333333',now()+interval '90 seconds','[{"key":"shop:order:item:model","quantity":2}]');
INSERT INTO public.purchasing_shopee_call_messages(run_id,part,text,status) VALUES
('22222222-2222-4222-8222-222222222222',0,'part one','sent'),
('22222222-2222-4222-8222-222222222222',1,'part two','pending');
DO $$ BEGIN
 IF public.finish_purchasing_shopee_call('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333') THEN RAISE EXCEPTION 'partial send must not finish'; END IF;
 IF EXISTS(SELECT 1 FROM public.purchasing_shopee_call_ledger) THEN RAISE EXCEPTION 'partial send must not consume quantity'; END IF;
 BEGIN
  INSERT INTO public.purchasing_shopee_call_runs(created_by) VALUES('11111111-1111-4111-8111-111111111111');
  RAISE EXCEPTION 'concurrent active run should be blocked';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 IF has_table_privilege('authenticated','public.purchasing_shopee_call_ledger','SELECT') OR has_table_privilege('anon','public.purchasing_shopee_call_runs','SELECT') THEN RAISE EXCEPTION 'private data exposed'; END IF;
 IF has_function_privilege('authenticated','public.finish_purchasing_shopee_call(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'client may finalize ledger'; END IF;
END $$;
UPDATE public.purchasing_shopee_call_messages SET status='sent' WHERE part=1;
SELECT public.finish_purchasing_shopee_call('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333');
SELECT public.finish_purchasing_shopee_call('22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333');
DO $$ BEGIN
 IF (SELECT quantity_sent FROM public.purchasing_shopee_call_ledger WHERE line_key='shop:order:item:model')<>2 THEN RAISE EXCEPTION 'double consumption'; END IF;
 IF (SELECT status FROM public.purchasing_shopee_call_runs WHERE id='22222222-2222-4222-8222-222222222222')<>'sent' THEN RAISE EXCEPTION 'run not finalized'; END IF;
END $$;
ROLLBACK;
