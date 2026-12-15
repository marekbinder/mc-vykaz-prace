-- Rozšíření tabulky klientů o IČO, adresu a kontaktní osobu.
-- Spusťte jednou v Supabase: SQL Editor → New query → Run.
-- Skript je bezpečné spustit opakovaně.

alter table public.client
  add column if not exists ico            text,
  add column if not exists address        text,
  add column if not exists contact_person text;

-- IČO: buď prázdné, nebo přesně 8 číslic (kontrolní číslici hlídá aplikace).
alter table public.client drop constraint if exists client_ico_format;
alter table public.client
  add constraint client_ico_format check (ico is null or ico ~ '^[0-9]{8}$');

-- Ať PostgREST (API Supabase) nové sloupce hned vidí.
notify pgrst, 'reload schema';
