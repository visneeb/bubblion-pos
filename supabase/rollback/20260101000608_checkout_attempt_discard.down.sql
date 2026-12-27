-- ROLLBACK for M6C-7 step 608 (20260101000608_checkout_attempt_discard.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only, after a fresh backup. REFUSES while any tombstone exists: dropping the table
-- would erase the record that those keys must never create an order. One transaction, no CASCADE.
-- The table is locked ACCESS EXCLUSIVE BEFORE the check (M6C-9): a discard that commits between the check and the DROP can no longer
-- be lost; it either commits first (the check then refuses) or waits until this transaction ends. Roll back 609 first.
-- MUST run as ONE transaction (psql -1 -v ON_ERROR_STOP=1 -f ...): the lock only protects the check if it is still held at the DROP.
-- Afterwards: npx supabase migration repair --status reverted 20260101000608
set local lock_timeout = '10s';
do $m6c7r$
begin
  if not exists (select 1 from pg_class where relname = 'discarded_attempts' and relnamespace = 'public'::regnamespace) then
    raise exception 'ROLLBACK_REFUSED: 608 is not applied';
  end if;
  if exists (select 1 from pg_class where relname = 'checkout_attempts' and relnamespace = 'public'::regnamespace) then
    raise exception 'ROLLBACK_REFUSED: roll back 609 first';
  end if;
  lock table public.discarded_attempts in access exclusive mode;
  if exists (select 1 from public.discarded_attempts) then
    raise exception 'ROLLBACK_REFUSED: discarded attempts exist; they are permanent records';
  end if;
end $m6c7r$;
drop trigger refuse_discarded on public.orders;
drop function public.discard_checkout_attempt(uuid, uuid);
drop table public.discarded_attempts;
drop function public.orders_refuse_discarded();
drop function public.discard_refuse_completed();
drop function public.discarded_attempts_immutable();
drop function public.attempt_lock(uuid);
do $m6c7s$
begin
  if exists (select 1 from pg_class where relname = 'discarded_attempts')
     or exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
                  and proname in ('discard_checkout_attempt', 'attempt_lock', 'orders_refuse_discarded', 'discard_refuse_completed', 'discarded_attempts_immutable'))
     or exists (select 1 from pg_trigger where tgname = 'refuse_discarded') then
    raise exception 'POSTCHECK: rollback incomplete';
  end if;
end $m6c7s$;
