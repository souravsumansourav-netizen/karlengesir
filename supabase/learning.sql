-- Learning: links (YouTube, Instagram, TikTok, X, any page) saved with a short AI summary and the tools they mention.
create table if not exists learning_items (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users(id) on delete cascade,
  url               text not null,
  link_key          text not null,                 -- normalised link (e.g. yt:VIDEOID) so a repeat costs nothing
  platform          text not null default 'web',   -- youtube | instagram | tiktok | x | web
  title             text not null default '',
  author            text not null default '',
  thumbnail         text,
  note              text not null default '',      -- text you pasted with the link (post caption etc.)
  transcript        text not null default '',
  transcript_source text,                          -- youtube | proxy | supadata | gemini-video | note | none
  supadata_credits  int not null default 0,
  topic             text not null default '',
  summary           jsonb not null default '[]'::jsonb,
  tools             jsonb not null default '[]'::jsonb,
  provider          text,
  status            text not null default 'ready' check (status in ('ready', 'failed')),
  error             text,
  created_at        timestamptz not null default now(),
  unique (user_id, link_key)
);
create index if not exists learning_items_user_idx on learning_items (user_id, created_at desc);
alter table learning_items enable row level security;
-- No policies: only the server (service role) reads and writes it.

notify pgrst, 'reload schema';
