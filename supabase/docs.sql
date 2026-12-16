-- ============================================================
-- Docs: Notion-style pages (made from notes or from scratch)
-- Run this whole file once in the Supabase SQL Editor (safe to re-run).
-- Every full-access account sees every doc (like the Notes board).
-- A doc can be shared by link: share_token set = link works;
-- share_mode 'view' (read only) or 'edit' (anyone with the link can edit).
-- Only server routes (service-role key) touch this table, so RLS is
-- deny-by-default for browser clients.
-- ============================================================
create table if not exists docs (
  id          uuid primary key default gen_random_uuid(),
  created_by  uuid references auth.users(id) on delete set null,
  title       text not null default '' check (char_length(title) <= 300),
  icon        text check (icon is null or char_length(icon) <= 16),
  cover       text check (cover is null or char_length(cover) <= 32),
  content     jsonb not null default '[]'::jsonb,
  excerpt     text not null default '' check (char_length(excerpt) <= 400),
  version     int  not null default 1,
  share_token text unique,
  share_mode  text not null default 'view' check (share_mode in ('view', 'edit')),
  source_note uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists docs_updated_idx on docs (updated_at desc);

alter table docs enable row level security;

notify pgrst, 'reload schema';
