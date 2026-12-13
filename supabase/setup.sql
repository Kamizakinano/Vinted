-- ============================================================
-- X2D Dmitrii — configurazione del database Supabase
-- Incolla tutto in: Supabase → SQL Editor → New query → Run.
-- Si può rieseguire senza problemi.
--
-- Accesso: possono leggere e scrivere SOLO gli utenti che hanno fatto login.
-- Ricordati di disattivare le iscrizioni libere
-- (Authentication → Sign In / Providers → "Allow new users to sign up": OFF)
-- e di creare a mano gli utenti (Authentication → Users → Add user).
-- ============================================================

-- Movimenti -----------------------------------------------------------
create table if not exists public.entries (
  id         text primary key,
  type       text   not null check (type in ('in', 'out')),
  date       date   not null,
  amount     bigint not null check (amount > 0),          -- in centesimi
  descr      text   not null,
  cat        text   not null default '',
  note       text   not null default '',
  links      jsonb  not null default '[]'::jsonb,         -- [{url, label}]
  shots      jsonb  not null default '[]'::jsonb,         -- id dei file nel bucket "shots"
  created    bigint,
  updated    bigint,
  created_by uuid   default auth.uid()
);
create index if not exists entries_date_idx on public.entries (date desc);

alter table public.entries enable row level security;
drop policy if exists "entries_auth_all" on public.entries;
create policy "entries_auth_all" on public.entries
  for all to authenticated using (true) with check (true);

-- Impostazioni (link del progetto) ------------------------------------
create table if not exists public.settings (
  key   text primary key,
  value jsonb not null
);
alter table public.settings enable row level security;
drop policy if exists "settings_auth_all" on public.settings;
create policy "settings_auth_all" on public.settings
  for all to authenticated using (true) with check (true);

-- Permessi delle tabelle per gli utenti che hanno fatto login --------
-- (servono se nel progetto "Grant API access to new tables" è disattivato)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.entries  to authenticated;
grant select, insert, update, delete on public.settings to authenticated;
revoke all on public.entries, public.settings from anon;

-- Screenshot (bucket privato) -----------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shots', 'shots', false, 10485760, array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic', 'image/heif'])
on conflict (id) do nothing;

drop policy if exists "shots_auth_select" on storage.objects;
drop policy if exists "shots_auth_insert" on storage.objects;
drop policy if exists "shots_auth_update" on storage.objects;
drop policy if exists "shots_auth_delete" on storage.objects;
create policy "shots_auth_select" on storage.objects for select to authenticated using (bucket_id = 'shots');
create policy "shots_auth_insert" on storage.objects for insert to authenticated with check (bucket_id = 'shots');
create policy "shots_auth_update" on storage.objects for update to authenticated using (bucket_id = 'shots');
create policy "shots_auth_delete" on storage.objects for delete to authenticated using (bucket_id = 'shots');
