-- UNAPPLIED. Apply before the page that calls it ships; the page before it keeps working once this is applied.
--
-- One answer on an EYE item, saved as one step (docs/47, Nerd Out 10 finding 10-2). The server gives the answer its
-- number and marks the item answered, or does neither. The page used to do this in two writes: when the second failed
-- it said nothing was saved, and trying again stored the answer twice.
--
-- p_expected_revision is the latest answer he could see (0 for none). If another answer landed since, this refuses
-- with 40001 so he can look before correcting it. Sending the same answer again after a lost reply returns the one
-- already stored.

create function public.mogmine_eye_answer(
  p_item_id text,
  p_expected_revision integer,
  p_choice text,
  p_free_text text,
  p_explanation text,
  p_assistance text
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_latest public.mogmine_eye_answers%rowtype;
  v_revision integer;
begin
  if v_user is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'expected revision must be zero or more' using errcode = '22023';
  end if;

  -- Two answers to one item wait for each other here.
  perform 1 from public.mogmine_eye_items as i
  where i.user_id = v_user and i.id = p_item_id
  for update;
  if not found then
    raise exception 'eye item not found' using errcode = '42501';
  end if;

  select a.* into v_latest from public.mogmine_eye_answers as a
  where a.user_id = v_user and a.item_id = p_item_id
  order by a.revision desc limit 1;

  v_revision := coalesce(v_latest.revision, 0);
  if v_revision = p_expected_revision then
    v_revision := v_revision + 1;
    insert into public.mogmine_eye_answers (user_id, item_id, revision, choice, free_text, explanation, assistance)
    values (v_user, p_item_id, v_revision, p_choice, p_free_text, p_explanation, p_assistance);
  elsif v_revision <> p_expected_revision + 1
     or (v_latest.choice, v_latest.free_text, v_latest.explanation, v_latest.assistance)
        is distinct from (p_choice, p_free_text, p_explanation, p_assistance) then
    raise exception 'a newer answer landed first' using errcode = '40001';
  end if;

  update public.mogmine_eye_items as i
  set status = 'answered', answered_at = clock_timestamp(), seen_at = coalesce(i.seen_at, clock_timestamp())
  where i.user_id = v_user and i.id = p_item_id;
  return v_revision;
end;
$$;
revoke all on function public.mogmine_eye_answer(text, integer, text, text, text, text) from public, anon;
grant execute on function public.mogmine_eye_answer(text, integer, text, text, text, text) to authenticated;
