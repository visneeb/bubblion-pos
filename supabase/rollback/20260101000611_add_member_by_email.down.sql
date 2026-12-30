-- ROLLBACK for M6E step 611 (20260101000611_add_member_by_email.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only. Drops the one function; memberships are not touched.
-- Afterwards: npx supabase migration repair --status reverted 20260101000611
set local lock_timeout = '10s';
drop function public.add_store_member_by_email(uuid, text, text);
drop function public.suggest_member_emails(uuid, text);
