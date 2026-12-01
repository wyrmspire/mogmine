-- MIGRATION NEEDS APPLYING (MM-W13). Owner applies via Grok; rename this file to the recorded version afterwards.
-- Part 1: week_reviews (docs/34 P0-5). Part 2: owner-typed attachments, chart renders and owner delete (P1-2, P1-3).

-- W13 lane D (docs/34 P0-5): week_reviews, one weekly review per owner per ISO week, saved with or without a week goal.
-- UNAPPLIED. Not re-runnable (like the W12 migration); apply once. Same shape as the W12 tables (20261201072013_mogmine_learning_loop): (user_id, id) key, the sanitized record in
-- `record jsonb`, generated query columns, owner RLS behind mogmine_is_allowed(), server-owned timestamps.
-- One review per week: the app derives id = 'week-review-<week>' and a unique (user_id, week) index backs it.

create table public.mogmine_week_reviews (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  record jsonb not null check (jsonb_typeof(record) = 'object' and (record->>'id' = id) is true),
  week text not null generated always as (record->>'week') stored check (week ~ '^[0-9]{4}-W[0-9]{2}$'),
  archived boolean not null generated always as (coalesce((record->>'archived')::boolean, false)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create unique index mogmine_week_reviews_week_idx on public.mogmine_week_reviews (user_id, week);

alter table public.mogmine_week_reviews enable row level security;
revoke all on table public.mogmine_week_reviews from public, anon, authenticated;
grant select, insert, update, delete on table public.mogmine_week_reviews to authenticated, service_role;
create policy mogmine_week_reviews_own on public.mogmine_week_reviews for all to authenticated
  using (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()))
  with check (user_id = (select auth.uid()) and (select public.mogmine_is_allowed()));
create trigger mogmine_week_reviews_touch before insert or update on public.mogmine_week_reviews
  for each row execute function public.mogmine_touch_row();

-- Preserve every existing restore target (as in 20261201072013) and add week_reviews to the invoker allowlist.
create or replace function public.mogmine_replace_rows(p_table text, p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_table is null or p_table not in ('mogmine_trades', 'mogmine_mood_records', 'mogmine_mood_candidates', 'mogmine_accounts', 'mogmine_balance_checks', 'mogmine_challenges', 'mogmine_playbooks', 'mogmine_plans', 'mogmine_drills', 'mogmine_calls', 'mogmine_prompt_dismissals', 'mogmine_daily_reviews', 'mogmine_practice_sessions', 'mogmine_lab_projects', 'mogmine_journal_entries', 'mogmine_goals', 'mogmine_memories', 'mogmine_week_reviews') then
    raise exception 'not a mogmine collection table: %', p_table using errcode = '22023';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'rows must be an array' using errcode = '22023';
  end if;
  perform set_config('mogmine.skip_cascade', 'on', true);
  execute format('delete from public.%I where user_id = auth.uid()', p_table);
  execute format('insert into public.%I (user_id, id, record) select auth.uid(), r->>''id'', r from jsonb_array_elements($1) as r', p_table)
    using p_rows;
  perform set_config('mogmine.skip_cascade', 'off', true);
end;
$$;
revoke all on function public.mogmine_replace_rows(text, jsonb) from public, anon;
grant execute on function public.mogmine_replace_rows(text, jsonb) to authenticated;

-- ───────────── Part 2 ─────────────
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
