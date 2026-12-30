-- M6C-1 step 5 "605": remove the transitional pieces. LOCAL ONLY until the Cloud rollout is approved.
--
--   * legacy_fill_store (the BEFORE INSERT trigger on all seven tables, and its function): after 604 every RPC and direct
--     insert supplies store_id itself, so nothing may fill it silently any more. An insert without a Store now fails
--     (the RLS check, or NOT NULL for a privileged caller).
--   * settings.id and settings_id_check: the singleton marker is obsolete, one row per Store is enforced by PRIMARY KEY (store_id).
--
-- APPLY ONLY WHEN the deployed frontend passes a Store everywhere and filters settings by store_id (src/features/settings/api/qr.ts
-- no longer does `.eq("id", true)`), because the column disappears and an old client would fail. 604 must be applied (checked below).
-- One DO block = one statement, all-or-nothing. No data changes.
set local lock_timeout = '10s';
do $m6c1d$
declare v_t text;
begin
  if not exists (select 1 from pg_proc where proname = 'my_stores' and pronamespace = 'public'::regnamespace)
     or exists (select 1 from pg_proc where proname = 'checkout' and pronamespace = 'public'::regnamespace and pronargs = 5) then  -- the old 5-argument checkout means 604 is missing
    raise exception 'PRECHECK: 604 is not applied';
  end if;
  foreach v_t in array array['categories','products','product_variants','orders','order_items','stock_movements','settings'] loop
    execute format('drop trigger legacy_fill_store on public.%I', v_t);
  end loop;
  drop function public.legacy_fill_store();
  alter table public.settings drop constraint settings_id_check;
  alter table public.settings drop column id;
  if exists (select 1 from pg_trigger where tgname = 'legacy_fill_store') or exists (select 1 from pg_proc where proname = 'legacy_fill_store') then
    raise exception 'POSTCHECK: legacy_fill_store still exists';
  end if;
  if exists (select 1 from pg_attribute where attrelid = 'public.settings'::regclass and attname = 'id' and not attisdropped) then
    raise exception 'POSTCHECK: settings.id still exists';
  end if;
end $m6c1d$;
