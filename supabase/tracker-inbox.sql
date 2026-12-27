-- ============================================================
-- Tracker: inbox of forwarded emails
-- Run this whole file once in the Supabase SQL Editor (safe to re-run).
-- Each item belongs to the person who forwarded it; only they see it.
-- Only server routes (service-role key) touch this table, so RLS is
-- deny-by-default for browser clients.
-- ============================================================

create table if not exists tracker_inbox (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  source_id    text not null unique,          -- Gmail's message id: the same email is never filed twice
  from_name    text,                          -- the original sender, when it can be read from the forward
  from_email   text,
  subject      text not null default '',
  snippet      text not null default '',
  received_at  timestamptz,
  storage_key  text,                          -- the original .eml in storage (removed once handled)
  size         integer not null default 0,
  status       text not null default 'new' check (status in ('new', 'added', 'dismissed')),
  task_id      uuid references tracker_tasks(id) on delete set null,
  handled_at   timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists tracker_inbox_user_idx on tracker_inbox (user_id, status, created_at desc);

alter table tracker_inbox enable row level security;

notify pgrst, 'reload schema';
