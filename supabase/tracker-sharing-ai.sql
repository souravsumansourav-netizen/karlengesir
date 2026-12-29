-- ============================================================
-- Tracker: share tasks one by one, and AI ordering
-- Run once in the Supabase SQL Editor (safe to re-run).
--
-- Sharing: every task belongs to its creator. space = 'shared' now means
-- "on the shared board" (anyone can see it and add it to their own board);
-- 'private' means only the creator sees it. Existing data keeps its meaning:
-- tasks from the old Shared space are shared, Private ones stay personal.
-- ============================================================

-- Someone else's shared task that a person added to their own board.
-- (Your own tasks are always on your board, so they have no row here.)
create table if not exists tracker_board (
  user_id   uuid not null references auth.users(id) on delete cascade,
  task_id   uuid not null references tracker_tasks(id) on delete cascade,
  added_at  timestamptz not null default now(),
  primary key (user_id, task_id)
);
create index if not exists tracker_board_task_idx on tracker_board (task_id);
alter table tracker_board enable row level security;

-- People already working with someone else's shared task keep it on their board:
-- it's on their Today list, or they set a reminder on it.
insert into tracker_board (user_id, task_id)
select distinct d.user_id, d.task_id
from tracker_today d
join tracker_tasks t on t.id = d.task_id
where t.space = 'shared' and t.owner_id <> d.user_id
on conflict do nothing;

insert into tracker_board (user_id, task_id)
select distinct r.user_id, r.task_id
from tracker_task_reminders r
join tracker_tasks t on t.id = r.task_id
where t.space = 'shared' and t.owner_id <> r.user_id
on conflict do nothing;

-- How many times a deadline was pushed later ("moved 3×").
alter table tracker_tasks add column if not exists due_moves int not null default 0;

-- ── AI ──

-- A short, readable profile of how each person works. Rebuilt from their history
-- about once a day, sent to whichever AI is in use, and editable by them.
create table if not exists tracker_ai_profile (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  profile     text not null default '',
  edited      boolean not null default false,  -- they changed it by hand
  built_at    timestamptz not null default now()
);
alter table tracker_ai_profile enable row level security;

-- Each person's AI order for a day (cached, so the AI is asked about once a day).
create table if not exists tracker_ai_plan (
  user_id     uuid not null references auth.users(id) on delete cascade,
  day         date not null,
  ranking     jsonb not null default '[]',   -- [{ id, reason, group }]
  dismissed   jsonb not null default '[]',   -- suggestion task ids they removed
  provider    text not null default 'rules',
  created_at  timestamptz not null default now(),
  primary key (user_id, day)
);
alter table tracker_ai_plan enable row level security;

-- Calls per provider per day, so we switch from Gemini to Groq before the free limit.
create table if not exists tracker_ai_usage (
  day        date not null,
  provider   text not null,
  calls      int not null default 0,
  exhausted  boolean not null default false,
  primary key (day, provider)
);
alter table tracker_ai_usage enable row level security;

-- What people did with tasks and suggestions: the history the profile is built from.
create table if not exists tracker_ai_events (
  id       bigint generated always as identity primary key,
  user_id  uuid not null references auth.users(id) on delete cascade,
  task_id  uuid,
  kind     text not null check (kind in ('accepted', 'dismissed', 'done', 'due_moved', 'planned', 'unplanned')),
  at       timestamptz not null default now()
);
create index if not exists tracker_ai_events_user_idx on tracker_ai_events (user_id, at desc);
alter table tracker_ai_events enable row level security;

notify pgrst, 'reload schema';
