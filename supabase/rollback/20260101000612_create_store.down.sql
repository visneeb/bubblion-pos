-- ROLLBACK for M6E step 612 (20260101000612_create_store.sql). NOT a migration: the CLI never applies this folder.
-- Run by hand against the LOCAL database only. Drops the function; Stores already created stay.
-- Afterwards: npx supabase migration repair --status reverted 20260101000612
set local lock_timeout = '10s';
drop function public.create_store(text);
