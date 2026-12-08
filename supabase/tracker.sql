-- ============================================================
-- Tracker module
-- Run this whole file once in the Supabase SQL Editor (safe to re-run).
-- Reads/writes go through server API routes (service-role key) that only
-- full-access accounts (rows in `admins`) can reach, so RLS is
-- deny-by-default for browser clients.
-- ============================================================

create extension if not exists "pgcrypto";

create table if not exists tracker_tasks (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users(id) on delete cascade,
  space         text not null default 'shared' check (space in ('shared', 'private')),
  title         text not null check (char_length(title) between 1 and 300),
  description   text not null default '' check (char_length(description) <= 20000),
  type          text not null check (type in ('operational', 'tactical', 'strategic', 'data')),
  timeline      text not null check (timeline in ('immediate', 'short', 'long')),
  status        text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  due_date      date,
  -- Original Outlook email this task was created from (stored in B2)
  email_key     text,
  email_name    text,
  email_from    text,
  email_date    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  completed_at  timestamptz
);

create index if not exists tracker_tasks_space_idx on tracker_tasks (space, status);
create index if not exists tracker_tasks_owner_idx on tracker_tasks (owner_id);

alter table tracker_tasks enable row level security;

-- Keep updated_at / completed_at current.
create or replace function tracker_touch()
  returns trigger
  language plpgsql
as $$
begin
  new.updated_at := now();
  if new.status = 'done' and (tg_op = 'INSERT' or old.status is distinct from 'done') then
    new.completed_at := now();
  elsif new.status <> 'done' then
    new.completed_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists tracker_tasks_touch on tracker_tasks;
create trigger tracker_tasks_touch
  before insert or update on tracker_tasks
  for each row execute function tracker_touch();

notify pgrst, 'reload schema';
