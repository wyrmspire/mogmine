-- Durable store for MogMine Swipe Trainer (real decks and Chris's swipe answers).
-- STATUS: WRITTEN, NOT APPLIED.
-- Apply targeted-only AFTER the MogMine PR merges (never run a blanket
-- `supabase db push` on the shared showmob-dev project; 20261130051600_retire_legacy_bars
-- must stay unapplied). MogMine objects only.
--
-- Design doc: MogSort proposals/2026-12-25-trainer-durable-store-design.md
-- Matches:
--   - MogMine lib/swipe-deck-import.ts (SwipeDeckImportManifest / picture_sha256)
--   - MogMine lib/swipe-trainer.ts (SwipeVerdict / SwipeJudgment / SWIPE_REASON_MAX)
--   - MogMine 20261218070000_mogmine_eye.sql (owner-scoped tables, RLS, explicit grants)
--   - MogMine 20261218134500_mogmine_eye_items_attachments.sql (owner_type extension)

-- ---------------------------------------------------------------------------
-- 1. Allow swipe deck pictures in the existing private attachment pipeline
-- ---------------------------------------------------------------------------
alter table public.mogmine_plan_attachments
  drop constraint if exists mogmine_plan_attachments_owner_type_check;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'mogmine_plan_attachments_owner_type_check'
      and conrelid = 'public.mogmine_plan_attachments'::regclass
  ) then
    alter table public.mogmine_plan_attachments
      add constraint mogmine_plan_attachments_owner_type_check
      check (owner_type in (
        'plans',
        'journal_entries',
        'daily_reviews',
        'week_reviews',
        'goals',
        'memories',
        'playbooks',
        'eye_items',
        'swipe_decks'
      ));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Immutable deck versions (versioned by canonical SHA-256 including picture hashes)
-- ---------------------------------------------------------------------------
create table if not exists public.mogmine_swipe_decks (
  user_id uuid not null references auth.users(id) on delete cascade,
  deck_id text not null,
  deck_version text not null,
  deck_kind text not null default 'swipe',
  question text not null,
  verdicts text[] not null default array['something_here', 'nothing_here', 'cant_tell'],
  reason_required_on text not null default 'something_here',
  card_count integer not null,
  created_at timestamptz not null default now(),

  primary key (user_id, deck_id, deck_version),

  constraint mogmine_swipe_decks_deck_id_valid check (
    btrim(deck_id) <> ''
    and char_length(deck_id) <= 120
    and deck_id !~* '^(demo|made[-_]?up|practice|fake|sample)([-_:]|$)'
  ),
  constraint mogmine_swipe_decks_version_sha256 check (
    deck_version ~ '^[0-9a-f]{64}$'
  ),
  constraint mogmine_swipe_decks_kind_swipe check (
    deck_kind = 'swipe'
  ),
  constraint mogmine_swipe_decks_question_valid check (
    btrim(question) <> ''
    and char_length(question) <= 1000
  ),
  constraint mogmine_swipe_decks_verdicts_exact check (
    verdicts = array['something_here', 'nothing_here', 'cant_tell']
  ),
  constraint mogmine_swipe_decks_reason_required_on_exact check (
    reason_required_on = 'something_here'
  ),
  constraint mogmine_swipe_decks_card_count_range check (
    card_count > 0 and card_count <= 500
  )
);

-- ---------------------------------------------------------------------------
-- 3. Immutable deck cards (every card bound to a real uploaded attachment)
-- ---------------------------------------------------------------------------
create table if not exists public.mogmine_swipe_cards (
  user_id uuid not null references auth.users(id) on delete cascade,
  deck_id text not null,
  deck_version text not null,
  card_id text not null,
  card_order integer not null,
  caption text not null,
  session_date date,
  story text,
  picture_file text not null,
  picture_sha256 text not null,
  picture_byte_size integer not null,
  attachment_id uuid not null references public.mogmine_plan_attachments(id) on delete restrict,
  wide_attachment_id uuid references public.mogmine_plan_attachments(id) on delete restrict,
  created_at timestamptz not null default now(),

  primary key (user_id, deck_id, deck_version, card_id),
  unique (user_id, deck_id, deck_version, card_order),

  constraint mogmine_swipe_cards_deck_fkey
    foreign key (user_id, deck_id, deck_version)
    references public.mogmine_swipe_decks (user_id, deck_id, deck_version)
    on delete cascade,

  constraint mogmine_swipe_cards_card_id_valid check (
    btrim(card_id) <> ''
    and char_length(card_id) <= 120
    and card_id !~* '^demo([-_:]|$)'
  ),
  constraint mogmine_swipe_cards_order_nonneg check (
    card_order >= 0
  ),
  constraint mogmine_swipe_cards_caption_valid check (
    btrim(caption) <> ''
    and char_length(caption) <= 500
  ),
  constraint mogmine_swipe_cards_story_valid check (
    story is null or (btrim(story) <> '' and char_length(story) <= 2000)
  ),
  constraint mogmine_swipe_cards_picture_file_valid check (
    btrim(picture_file) <> '' and char_length(picture_file) <= 255
  ),
  constraint mogmine_swipe_cards_picture_sha256_valid check (
    picture_sha256 ~ '^[0-9a-f]{64}$'
  ),
  constraint mogmine_swipe_cards_picture_size_valid check (
    picture_byte_size > 0 and picture_byte_size <= 5242880
  )
);

create index if not exists mogmine_swipe_cards_attachment_idx
  on public.mogmine_swipe_cards (attachment_id);

create index if not exists mogmine_swipe_cards_wide_attachment_idx
  on public.mogmine_swipe_cards (wide_attachment_id)
  where wide_attachment_id is not null;

-- ---------------------------------------------------------------------------
-- 4. Durable swipe judgments (one row per deck version, card, and judge)
-- ---------------------------------------------------------------------------
create table if not exists public.mogmine_swipe_judgments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  deck_id text not null,
  deck_version text not null,
  card_id text not null,
  verdict text not null,
  reason text not null default '',
  judged_at timestamptz not null default now(),
  created_at timestamptz not null default now(),

  -- One row per (deck version, card, judge); user_id is the judge (Chris's login).
  constraint mogmine_swipe_judgments_one_per_card
    unique (user_id, deck_id, deck_version, card_id),

  -- Every judgment must belong to a registered, non-demo card of the exact deck_version.
  constraint mogmine_swipe_judgments_card_fkey
    foreign key (user_id, deck_id, deck_version, card_id)
    references public.mogmine_swipe_cards (user_id, deck_id, deck_version, card_id)
    on delete restrict,

  constraint mogmine_swipe_judgments_verdict_valid check (
    verdict in ('something_here', 'nothing_here', 'cant_tell')
  ),
  constraint mogmine_swipe_judgments_reason_length check (
    char_length(reason) <= 2000
  ),
  constraint mogmine_swipe_judgments_reason_required check (
    verdict <> 'something_here' or btrim(reason) <> ''
  )
);

create index if not exists mogmine_swipe_judgments_user_judged_idx
  on public.mogmine_swipe_judgments (user_id, judged_at desc);

-- ---------------------------------------------------------------------------
-- 5. Row-Level Security + Explicit Grants (authenticated + service_role)
-- ---------------------------------------------------------------------------
alter table public.mogmine_swipe_decks enable row level security;
alter table public.mogmine_swipe_cards enable row level security;
alter table public.mogmine_swipe_judgments enable row level security;

-- Explicit table grants (learned from 20261218140351_mogmine_plan_attachments_grants.sql).
-- Decks & cards are immutable once seeded; judgments support insert + delete (undo), no update.
grant select, insert on table public.mogmine_swipe_decks to authenticated;
grant select, insert, delete on table public.mogmine_swipe_decks to service_role;

grant select, insert on table public.mogmine_swipe_cards to authenticated;
grant select, insert, delete on table public.mogmine_swipe_cards to service_role;

grant select, insert, delete on table public.mogmine_swipe_judgments to authenticated;
grant select, insert, delete on table public.mogmine_swipe_judgments to service_role;

-- Policies wrap auth.uid() in (select auth.uid()) so Postgres evaluates it once per statement.
drop policy if exists mogmine_swipe_decks_owner_select on public.mogmine_swipe_decks;
create policy mogmine_swipe_decks_owner_select on public.mogmine_swipe_decks
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists mogmine_swipe_decks_owner_insert on public.mogmine_swipe_decks;
create policy mogmine_swipe_decks_owner_insert on public.mogmine_swipe_decks
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists mogmine_swipe_cards_owner_select on public.mogmine_swipe_cards;
create policy mogmine_swipe_cards_owner_select on public.mogmine_swipe_cards
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists mogmine_swipe_cards_owner_insert on public.mogmine_swipe_cards;
create policy mogmine_swipe_cards_owner_insert on public.mogmine_swipe_cards
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists mogmine_swipe_judgments_owner_select on public.mogmine_swipe_judgments;
create policy mogmine_swipe_judgments_owner_select on public.mogmine_swipe_judgments
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists mogmine_swipe_judgments_owner_insert on public.mogmine_swipe_judgments;
create policy mogmine_swipe_judgments_owner_insert on public.mogmine_swipe_judgments
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists mogmine_swipe_judgments_owner_delete on public.mogmine_swipe_judgments;
create policy mogmine_swipe_judgments_owner_delete on public.mogmine_swipe_judgments
  for delete to authenticated
  using ((select auth.uid()) = user_id);

