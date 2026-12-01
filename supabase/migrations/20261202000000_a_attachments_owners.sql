-- MM-W13 lane a-attach (placeholder version). Generalizes mogmine_plan_attachments to any journal owner and adds
-- chart renders (SVG) plus owner delete. Idempotent where possible.
-- NOTE: `plan_id` is kept as the OWNER ID column for every owner_type (the name is historical; renaming would break
-- the applied table and old clients). Read it as "owner_id" together with `owner_type`.

alter table public.mogmine_plan_attachments
  add column if not exists owner_type text not null default 'plans';
alter table public.mogmine_plan_attachments
  add column if not exists manifest jsonb;

alter table public.mogmine_plan_attachments drop constraint if exists mogmine_plan_attachments_owner_type_check;
alter table public.mogmine_plan_attachments add constraint mogmine_plan_attachments_owner_type_check
  check (owner_type in ('plans', 'journal_entries', 'week_reviews', 'goals', 'memories', 'playbooks'));

alter table public.mogmine_plan_attachments drop constraint if exists mogmine_plan_attachments_kind_check;
alter table public.mogmine_plan_attachments add constraint mogmine_plan_attachments_kind_check
  check (kind in ('chart_screenshot', 'chart_render'));

alter table public.mogmine_plan_attachments drop constraint if exists mogmine_plan_attachments_mime_type_check;
alter table public.mogmine_plan_attachments add constraint mogmine_plan_attachments_mime_type_check
  check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'));

-- SVG only for chart_render, and chart_render only as SVG.
alter table public.mogmine_plan_attachments drop constraint if exists mogmine_plan_attachments_svg_only_render;
alter table public.mogmine_plan_attachments add constraint mogmine_plan_attachments_svg_only_render
  check ((mime_type = 'image/svg+xml') = (kind = 'chart_render'));

-- Manifest only on chart_render, at most 32 KB.
alter table public.mogmine_plan_attachments drop constraint if exists mogmine_plan_attachments_manifest_check;
alter table public.mogmine_plan_attachments add constraint mogmine_plan_attachments_manifest_check
  check (manifest is null or (kind = 'chart_render' and pg_column_size(manifest) <= 32768));

create index if not exists mogmine_plan_attachments_owner_idx
  on public.mogmine_plan_attachments (user_id, owner_type, plan_id);

update storage.buckets
set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']
where id = 'mogmine-plan-attachments';

drop policy if exists "mogmine_plan_attachments_owner_delete" on public.mogmine_plan_attachments;
create policy "mogmine_plan_attachments_owner_delete" on public.mogmine_plan_attachments
  for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "mogmine_plan_attachment_objects_owner_delete" on storage.objects;
create policy "mogmine_plan_attachment_objects_owner_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'mogmine-plan-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
