-- Tracker: optional milestones per task (run once, after tracker.sql).
-- Each task stores up to 5 milestones as [{ "id": "...", "title": "...", "done": false }].
alter table public.tracker_tasks
  add column if not exists milestones jsonb not null default '[]'::jsonb;

alter table public.tracker_tasks
  drop constraint if exists tracker_tasks_milestones_check;
alter table public.tracker_tasks
  add constraint tracker_tasks_milestones_check
  check (jsonb_typeof(milestones) = 'array' and jsonb_array_length(milestones) <= 5);

notify pgrst, 'reload schema';
