-- ============================================================
-- Tracker: each person's "Today" list
-- Run once in the Supabase SQL Editor (safe to re-run).
-- A row = "this person planned this task for a day". Unfinished rows
-- from earlier days show as "Carried over" — no nightly job needed.
-- ============================================================

create table if not exists tracker_today (
  user_id     uuid not null references auth.users(id) on delete cascade,
  task_id     uuid not null references tracker_tasks(id) on delete cascade,
  planned_on  date not null,               -- day it was first added (IST)
  position    int  not null default 0,     -- the person's own order
  added_at    timestamptz not null default now(),
  primary key (user_id, task_id)
);

create index if not exists tracker_today_user_idx on tracker_today (user_id, position);

-- Browser clients never touch this table directly; the API uses the service role.
alter table tracker_today enable row level security;

notify pgrst, 'reload schema';
