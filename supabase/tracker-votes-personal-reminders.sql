-- 1) Up/down votes on tasks: each person's own priority signal. Up-voted tasks move up in All tasks
--    (and the AI is told), down-voted ones move down. Only the voter is affected.
create table if not exists tracker_votes (
  user_id     uuid not null references auth.users(id) on delete cascade,
  task_id     uuid not null references tracker_tasks(id) on delete cascade,
  vote        smallint not null check (vote in (-1, 1)),
  updated_at  timestamptz not null default now(),
  primary key (user_id, task_id)
);
alter table tracker_votes enable row level security;

-- 2) Reminders on Personal tasks (same push + Cloud Scheduler job as task reminders).
create table if not exists tracker_personal_reminders (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  personal_id  uuid not null references tracker_personal(id) on delete cascade,
  remind_at    timestamptz not null,
  sent_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists tracker_personal_reminders_due_idx on tracker_personal_reminders (remind_at) where sent_at is null;
create index if not exists tracker_personal_reminders_user_idx on tracker_personal_reminders (user_id);
alter table tracker_personal_reminders enable row level security;
-- No policies: only the server (service role) reads and writes these tables.

notify pgrst, 'reload schema';
