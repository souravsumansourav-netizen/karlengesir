-- ============================================================
-- Tracker: a card colour (gradient) per task
-- Run this whole file once in the Supabase SQL Editor (safe to re-run).
-- null = follow the timeline (Immediate = Sunrise, Short-term = Ocean,
-- Long-term = Meadow).
-- ============================================================
alter table tracker_tasks add column if not exists gradient text;

alter table tracker_tasks drop constraint if exists tracker_tasks_gradient_check;
alter table tracker_tasks add constraint tracker_tasks_gradient_check
  check (gradient is null or gradient in ('sunrise', 'ocean', 'meadow', 'violet', 'rose', 'peach', 'aqua', 'graphite'));

notify pgrst, 'reload schema';
