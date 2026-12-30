-- Ask AI: each person's last 5 chats (questions and answers only; file contents are never stored).
create table if not exists ai_chats (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  title       text not null default 'Chat',
  source      jsonb,
  messages    jsonb not null default '[]'::jsonb,
  updated_at  timestamptz not null default now()
);
create index if not exists ai_chats_user_idx on ai_chats (user_id, updated_at desc);
alter table ai_chats enable row level security;
-- No policies: only the server (service role) reads and writes this table.
