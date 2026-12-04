-- ============================================================
-- Drive module + user profiles
-- Run this whole file once in the Supabase SQL Editor (safe to re-run).
-- All Drive reads/writes go through server API routes using the
-- service-role key, so RLS below is deny-by-default for clients.
-- ============================================================

create extension if not exists "pgcrypto";

-- ─── Profiles (username for every signed-up user) ────────────
create table if not exists profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  username   text not null,
  email      text,
  full_name  text,
  created_at timestamptz not null default now()
);
create unique index if not exists profiles_username_lower_idx on profiles (lower(username));
create index if not exists profiles_email_lower_idx on profiles (lower(email));

alter table profiles enable row level security;
drop policy if exists "profiles: self read" on profiles;
create policy "profiles: self read" on profiles for select using (id = auth.uid());

-- Create a profile automatically whenever a user signs up.
create or replace function handle_new_user()
  returns trigger
  language plpgsql
  security definer
  set search_path = public
as $$
declare
  base_name text;
  final_name text;
begin
  base_name := lower(regexp_replace(
    coalesce(nullif(new.raw_user_meta_data->>'username', ''), split_part(new.email, '@', 1)),
    '[^a-zA-Z0-9_.]', '', 'g'));
  if base_name is null or length(base_name) < 3 then
    base_name := 'user' || substr(new.id::text, 1, 6);
  end if;
  final_name := base_name;
  if exists (select 1 from profiles where lower(username) = final_name) then
    final_name := base_name || substr(new.id::text, 1, 4);
  end if;

  insert into profiles (id, username, email, full_name)
  values (new.id, final_name, new.email, new.raw_user_meta_data->>'full_name')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- Backfill profiles for users that already exist.
insert into profiles (id, username, email)
select u.id,
       lower(regexp_replace(split_part(u.email, '@', 1), '[^a-zA-Z0-9_.]', '', 'g')) || substr(u.id::text, 1, 4),
       u.email
from auth.users u
where not exists (select 1 from profiles p where p.id = u.id);

-- ─── Drive items (folders + files) ───────────────────────────
create table if not exists drive_items (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users(id) on delete cascade,
  created_by    uuid references auth.users(id) on delete set null,
  parent_id     uuid references drive_items(id) on delete cascade,
  type          text not null check (type in ('folder', 'file')),
  name          text not null check (length(name) between 1 and 255),
  storage_key   text,
  mime_type     text,
  size_bytes    bigint not null default 0,
  starred       boolean not null default false,
  trashed_at    timestamptz,
  trashed_root  boolean not null default false,
  link_enabled  boolean not null default false,
  link_token    text unique,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists drive_items_owner_parent_idx on drive_items (owner_id, parent_id);
create index if not exists drive_items_parent_idx on drive_items (parent_id);
create index if not exists drive_items_updated_idx on drive_items (owner_id, updated_at desc);

-- ─── Per-user sharing ────────────────────────────────────────
create table if not exists drive_shares (
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references drive_items(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null check (role in ('viewer', 'editor')),
  created_at timestamptz not null default now(),
  unique (item_id, user_id)
);
create index if not exists drive_shares_user_idx on drive_shares (user_id);

alter table drive_items  enable row level security;
alter table drive_shares enable row level security;
-- No client policies: only the service role (server API) can read/write.

-- ─── Helpers ─────────────────────────────────────────────────
-- The item itself plus every ancestor folder (depth 0 = the item).
create or replace function drive_ancestors(p_item uuid)
  returns table (id uuid, name text, parent_id uuid, owner_id uuid, type text,
                 link_enabled boolean, link_token text, trashed_at timestamptz, depth int)
  language sql stable
as $$
  with recursive chain as (
    select d.id, d.name, d.parent_id, d.owner_id, d.type, d.link_enabled, d.link_token, d.trashed_at, 0 as depth
      from drive_items d where d.id = p_item
    union all
    select d.id, d.name, d.parent_id, d.owner_id, d.type, d.link_enabled, d.link_token, d.trashed_at, c.depth + 1
      from drive_items d join chain c on d.id = c.parent_id
     where c.depth < 100
  )
  select * from chain;
$$;

-- The item itself plus every descendant (depth 0 = the item).
create or replace function drive_descendants(p_item uuid)
  returns table (id uuid, type text, storage_key text, size_bytes bigint, trashed_at timestamptz, depth int)
  language sql stable
as $$
  with recursive tree as (
    select d.id, d.type, d.storage_key, d.size_bytes, d.trashed_at, 0 as depth
      from drive_items d where d.id = p_item
    union all
    select d.id, d.type, d.storage_key, d.size_bytes, d.trashed_at, t.depth + 1
      from drive_items d join tree t on d.parent_id = t.id
     where t.depth < 100
  )
  select * from tree;
$$;

-- Per-user Drive usage.
create or replace function drive_usage(p_owner uuid)
  returns bigint
  language sql stable
as $$
  select coalesce(sum(size_bytes), 0)::bigint from drive_items where owner_id = p_owner and type = 'file';
$$;

-- Storage quota now counts both the public file library and Drive files.
create or replace function get_storage_usage()
  returns table (total_bytes bigint, file_count bigint)
  language sql
  security definer
  stable
as $$
  select
    (coalesce((select sum(size_bytes) from files), 0)
      + coalesce((select sum(size_bytes) from drive_items where type = 'file'), 0))::bigint as total_bytes,
    ((select count(*) from files) + (select count(*) from drive_items where type = 'file'))::bigint as file_count;
$$;

-- ─── Full-access accounts ────────────────────────────────────
-- Accounts in the existing `admins` table get full access (home, Notes, Drive, Admin).
-- Everyone else who signs up only sees Drive. To grant full access after an account
-- exists, run (replace the email):
--   insert into admins (user_id) select id from auth.users where email = 'someone@example.com'
--   on conflict do nothing;

-- Make the API see the new tables immediately.
notify pgrst, 'reload schema';
