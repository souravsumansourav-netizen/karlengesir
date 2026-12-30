-- Tracker → Personal: private notes-style tasks. Only the owner ever sees them; never shared,
-- never in All tasks, My day, AI ordering or reminders. Completed ones are removed after 24 hours.
create table if not exists tracker_personal (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  title       text not null default '',
  body        text not null default '',
  color       text not null default 'blue' check (color in ('blue', 'red', 'yellow', 'green')),
  done_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists tracker_personal_user_idx on tracker_personal (user_id, updated_at desc);
alter table tracker_personal enable row level security;
-- No policies: only the server (service role) reads and writes this table, always filtered by owner.
