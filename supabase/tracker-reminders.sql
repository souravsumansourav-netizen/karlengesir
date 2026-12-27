-- ============================================================
-- Tracker: daily deadline reminders (browser push notifications)
-- Run this whole file once in the Supabase SQL Editor (safe to re-run).
-- Only server routes (service-role key) touch these tables, so RLS is
-- deny-by-default for browser clients.
-- ============================================================

-- One row per device/browser that turned notifications on.
create table if not exists tracker_push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  endpoint    text not null unique check (char_length(endpoint) <= 1000),
  p256dh      text not null check (char_length(p256dh) <= 200),
  auth        text not null check (char_length(auth) <= 100),
  user_agent  text not null default '' check (char_length(user_agent) <= 300),
  created_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now()
);

create index if not exists tracker_push_subscriptions_user_idx on tracker_push_subscriptions (user_id);
alter table tracker_push_subscriptions enable row level security;

-- One daily summary per person per day (IST), so a retried scheduler run never sends twice.
create table if not exists tracker_reminder_log (
  user_id     uuid not null references auth.users(id) on delete cascade,
  day         date not null,
  task_count  int  not null default 0,
  sent_at     timestamptz not null default now(),
  primary key (user_id, day)
);

alter table tracker_reminder_log enable row level security;

-- Finds open tasks with a deadline quickly.
create index if not exists tracker_tasks_due_idx on tracker_tasks (due_date) where status <> 'done';

notify pgrst, 'reload schema';
