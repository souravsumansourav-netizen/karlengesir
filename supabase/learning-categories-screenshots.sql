-- Learning: categories (AI-picked, editable) and screenshot posts (carousels, picture posts).
alter table learning_items add column if not exists category text;
alter table learning_items add column if not exists images jsonb not null default '[]'::jsonb;  -- storage paths in the "learning" bucket

-- Private bucket for screenshots; only the server (service role) reads and writes it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('learning', 'learning', false, 8388608, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/gif'])
on conflict (id) do nothing;

notify pgrst, 'reload schema';
