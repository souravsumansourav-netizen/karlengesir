-- ============================================================
-- Tracker: categories of work + longer milestone journeys
-- Run this whole file once in the Supabase SQL Editor (safe to re-run).
-- Only server routes (service-role key) touch these tables, so RLS is
-- deny-by-default for browser clients.
-- ============================================================

-- A category is a group of work (Brand work, DPDP, …).
--   space = 'both'    built-in, shown in Shared and in everyone's Private
--   space = 'shared'  added in Shared, visible to everyone with full access
--   space = 'private' added in Private, visible only to its creator
create table if not exists tracker_categories (
  id          uuid primary key default gen_random_uuid(),
  space       text not null check (space in ('both', 'shared', 'private')),
  owner_id    uuid references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 40),
  color       text not null default '#0a84ff' check (color ~ '^#[0-9a-fA-F]{6}$'),
  position    int  not null default 100,
  created_at  timestamptz not null default now(),
  check (space <> 'private' or owner_id is not null)
);

create index if not exists tracker_categories_space_idx on tracker_categories (space, owner_id);
alter table tracker_categories enable row level security;

-- The four built-in categories (only inserted once).
insert into tracker_categories (space, name, color, position)
select 'both', v.name, v.color, v.position
from (values
  ('Brand work', '#ff375f', 1),
  ('DigiGold',   '#ff9f0a', 2),
  ('Tech work',  '#5e5ce6', 3),
  ('DPDP',       '#30b0c7', 4)
) as v(name, color, position)
where not exists (select 1 from tracker_categories where space = 'both');

-- Each task belongs to one category (none = "Uncategorised").
-- Deleting a category never deletes its tasks; they become uncategorised.
alter table tracker_tasks
  add column if not exists category_id uuid references tracker_categories(id) on delete set null;
create index if not exists tracker_tasks_category_idx on tracker_tasks (category_id);

-- Milestones are now a task's journey: allow up to 12.
alter table tracker_tasks drop constraint if exists tracker_tasks_milestones_check;
do $$
declare c record;
begin
  -- Drop whichever check limits the milestones array (its generated name may differ).
  for c in
    select conname from pg_constraint
    where conrelid = 'public.tracker_tasks'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%milestones%'
  loop
    execute format('alter table public.tracker_tasks drop constraint %I', c.conname);
  end loop;
end $$;
alter table tracker_tasks add constraint tracker_tasks_milestones_check
  check (jsonb_typeof(milestones) = 'array' and jsonb_array_length(milestones) <= 12);

notify pgrst, 'reload schema';
