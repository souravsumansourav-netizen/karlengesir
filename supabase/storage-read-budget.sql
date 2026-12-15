-- Daily budget for reads from Backblaze B2, shared by every Cloud Run instance.
--
-- B2's free tier caps downloads per day (Class B transactions and download bandwidth).
-- When the cap is hit B2 refuses every read until 00:00 UTC (5:30 AM IST), which takes
-- down previews, downloads, Drive, Notes images and the Tracker email viewer at once.
-- The app counts its own reads here and stops a little below the cap, pausing
-- thumbnails/previews first so real downloads keep working for longest.
--
-- Run once in the Supabase SQL Editor. Safe to run again.

create table if not exists public.storage_reads_daily (
  day     date primary key,
  reads   integer not null default 0,
  bytes   bigint  not null default 0,
  capped  boolean not null default false  -- B2 itself said the cap was hit today
);

alter table public.storage_reads_daily enable row level security;
-- No policies: only the service role (server) can touch it.

-- Ask permission for one read. p_kind is 'preview' or 'download'; p_size is the file's
-- size if known (0 otherwise). Previews may only use p_preview_share of the budget.
-- Returns 'ok' (counted), 'paused' (previews paused, downloads still fine) or 'limit'.
create or replace function public.storage_read_take(
  p_kind text,
  p_size bigint,
  p_max_reads integer,
  p_max_bytes bigint,
  p_preview_share numeric
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  d date := (now() at time zone 'utc')::date;
  r public.storage_reads_daily;
  share numeric := case when p_kind = 'preview' then p_preview_share else 1 end;
begin
  insert into public.storage_reads_daily(day) values (d) on conflict (day) do nothing;
  select * into r from public.storage_reads_daily where day = d for update;

  if r.capped then return 'limit'; end if;

  if r.reads + 1 > p_max_reads * share
     or r.bytes + greatest(p_size, 0) > p_max_bytes * share then
    return case when p_kind = 'preview'
                     and r.reads + 1 <= p_max_reads
                     and r.bytes + greatest(p_size, 0) <= p_max_bytes
                then 'paused' else 'limit' end;
  end if;

  update public.storage_reads_daily
     set reads = reads + 1, bytes = bytes + greatest(p_size, 0)
   where day = d;
  return 'ok';
end;
$$;

-- Correct the byte count once the real size is known (p_delta may be negative).
create or replace function public.storage_read_bytes(p_delta bigint) returns void
language sql security definer set search_path = public as $$
  update public.storage_reads_daily set bytes = greatest(bytes + p_delta, 0)
   where day = (now() at time zone 'utc')::date;
$$;

-- B2 refused a read because of its cap: stop asking until tomorrow (UTC).
create or replace function public.storage_read_capped() returns void
language sql security definer set search_path = public as $$
  insert into public.storage_reads_daily(day, capped)
  values ((now() at time zone 'utc')::date, true)
  on conflict (day) do update set capped = true;
$$;

-- Old rows are tiny, but keep the table short anyway.
delete from public.storage_reads_daily where day < current_date - 60;

revoke all on function public.storage_read_take(text, bigint, integer, bigint, numeric) from public, anon, authenticated;
revoke all on function public.storage_read_bytes(bigint) from public, anon, authenticated;
revoke all on function public.storage_read_capped() from public, anon, authenticated;
grant execute on function public.storage_read_take(text, bigint, integer, bigint, numeric) to service_role;
grant execute on function public.storage_read_bytes(bigint) to service_role;
grant execute on function public.storage_read_capped() to service_role;

notify pgrst, 'reload schema';
