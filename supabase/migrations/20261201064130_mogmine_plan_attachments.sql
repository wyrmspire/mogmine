-- Applied 2026-12-01 on showmob-dev as version 20261201064130 (mogmine_plan_attachments). Policy names carry the mogmine_ prefix.
-- Select/insert only: attachments are immutable. Deleting a plan screenshot needs a follow-up policy (RM-P7).
create table public.mogmine_plan_attachments (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null,
  kind text not null check (kind = 'chart_screenshot'),
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  byte_size integer not null check (byte_size > 0 and byte_size <= 5242880),
  label text not null default 'Chart Screenshot',
  timeframe text,
  captured_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint mogmine_plan_attachments_owner_path check (storage_path like (user_id::text || '/%'))
);

alter table public.mogmine_plan_attachments enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('mogmine-plan-attachments', 'mogmine-plan-attachments', false, 5242880,
        array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "mogmine_plan_attachments_owner_select" on public.mogmine_plan_attachments
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "mogmine_plan_attachments_owner_insert" on public.mogmine_plan_attachments
  for insert to authenticated with check ((select auth.uid()) = user_id);

create policy "mogmine_plan_attachment_objects_owner_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'mogmine-plan-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "mogmine_plan_attachment_objects_owner_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'mogmine-plan-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
