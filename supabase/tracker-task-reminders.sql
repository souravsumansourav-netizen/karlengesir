-- ============================================================
-- Tracker: reminders at a chosen time for one task
-- Run this whole file once in the Supabase SQL Editor (safe to re-run).
-- Each reminder belongs to the person who set it; only they are notified.
-- Only server routes (service-role key) touch this table, so RLS is
-- deny-by-default for browser clients.
-- ============================================================

create table if not exists tracker_task_reminders (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references tracker_tasks(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  remind_at   timestamptz not null,
  sent_at     timestamptz,
  created_at  timestamptz not null default now()
);

-- The 30-minute run looks for unsent reminders that are due.
create index if not exists tracker_task_reminders_due_idx on tracker_task_reminders (remind_at) where sent_at is null;
create index if not exists tracker_task_reminders_user_idx on tracker_task_reminders (user_id, task_id);

alter table tracker_task_reminders enable row level security;

notify pgrst, 'reload schema';
