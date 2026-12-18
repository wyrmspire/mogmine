-- EYE seed (docs/47): the four real items awaiting Chris's judgment on
-- 2026-12-18, filed by the lanes that produced them. Run AFTER the EYE
-- migration (20261218070000_mogmine_eye.sql) is applied, in the SQL editor
-- or with the service role — never as part of the migration itself.
-- Idempotent: re-running inserts nothing twice. The owner is resolved as
-- the single row of mogmine_allowed_users; the script refuses to guess
-- when there isn't exactly one.
--
-- All four artifacts are REFERENCES (repo + commit + what the picture is),
-- not images: the specimen PNGs live in the MogMech repo and are not
-- web-served by MogMine. v1 renders the reference; the image pipeline is
-- named as not-in-v1 in docs/47.

do $$
declare
  v_owner uuid;
  v_count integer;
begin
  select count(*) into v_count from public.mogmine_allowed_users;
  if v_count <> 1 then
    raise exception 'eye seed needs exactly one mogmine_allowed_users row, found %', v_count;
  end if;
  select user_id into v_owner from public.mogmine_allowed_users limit 1;

  insert into public.mogmine_eye_items
    (user_id, id, agent, category, priority, question, detail, options, artifact)
  values
  (
    v_owner,
    'w54-floored-stops',
    'Tappy · MogMech W54',
    'picture_verdict',
    'normal',
    'Do the floored ATR stops look right?',
    'Your call on 2026-12-17: in a low-ATR consolidation the ATR-fraction stop lands inside the range and "doesn''t really count" — so the ATR candidate rule is now floored at the range extreme (atr_range_floor; the compression flag stays diagnostic, pre-compression ATR was not adopted). Measured first: 60.6% of the 17,648 census opportunities had the raw 1.5xATR stop inside the range; the floored median stop is 19.75pt against a raw 9.64pt. The three redrawn specimen pictures carry floors of 19.50, 27.50 and 17.50pt. This verdict is on the pictures: do the floored stops read right at your scale?',
    '[{"id":"looks_right","label":"Looks right"},{"id":"weird","label":"Weird"},{"id":"wrong","label":"Wrong"}]'::jsonb,
    '{"kind":"specimen","ref":"MogMech W54 floored stop pictures, 3 specimens (floors 19.50 / 27.50 / 17.50 pt); rule decision MogSort bcb53af, measurement MogMech f369baa, pictures MogMech 3b0797d","label":"Floored stop pictures — three specimens"}'::jsonb
  ),
  (
    v_owner,
    'w55-route-picture-fix',
    'Tappy · MogMech W55',
    'picture_verdict',
    'normal',
    'Is the corrected route picture right now?',
    'You flagged the Apr 8 "clear" long picture as weird: the destination label read as -6.25pt, behind entry. It was a label defect, not data — destination z16 (ONH) is +6.25pt above entry 6840.50, and the bare " - " separator in the label read as a minus sign. Labels are now signed (+6.25pt), specify_route refuses non-positive distances, and a census re-check found 0 of 306 routes with a destination behind entry. All three W53 pictures were regenerated. This verdict is on the corrected picture.',
    '[{"id":"looks_right","label":"Looks right"},{"id":"weird","label":"Still weird"},{"id":"wrong","label":"Wrong"}]'::jsonb,
    '{"kind":"specimen","ref":"MogMech 84d61a4 (W55 signed labels); picture W53-route-picture-2026-04-08-long-clear.png, regenerated","label":"Corrected route picture — Apr 8 long, destination +6.25pt"}'::jsonb
  ),
  (
    v_owner,
    'w4-8pm-reversal-definition',
    'Tappy · Workbench W4',
    'definition_pick',
    'blocking',
    'Which 8 p.m. reversal definition should Detect use?',
    'You confirmed the time on 2026-12-17: 8 p.m. Central. The W4 Define produced four candidate definitions of the 8 p.m. reversal; Detect cannot run until one is picked, so this row is marked blocking — the workbench is parked on it. Pick one, or describe your own in the suggestion box.',
    '[{"id":"a_evening_drive_swing","label":"A · evening_drive_swing"},{"id":"b_pre2000_extreme_sweep","label":"B · pre2000_extreme_sweep"},{"id":"c_pre2000_leg_break","label":"C · pre2000_leg_break"},{"id":"d_rth_drift_reversal","label":"D · rth_drift_reversal"}]'::jsonb,
    '{"kind":"experiment","ref":"MogSort workbench W4 Define (d526275); time confirmed MogSort dddd7af","label":"W4 Define — four candidate definitions"}'::jsonb
  ),
  (
    v_owner,
    's003-straddle-vs-split',
    'Tappy · MogSort S-003',
    'definition_pick',
    'blocking',
    'When zones straddle price: one merged zone, or two demoted lines?',
    'The smallest producer disagreement (S-003): on the reference specimen (zones at 98 and 102 with price between them), the reference construction and the g7/fork merge into ONE zone containing price; the mirror construction keeps TWO demoted lines instead. Both are internally consistent — this is a semantics call only you can make. The registry entries prior_levels and zone_geometry stay contested (OPEN, S-003) until it lands, so this row is marked blocking.',
    '[{"id":"merge_one_zone","label":"One merged zone containing price"},{"id":"two_demoted_lines","label":"Two demoted lines"}]'::jsonb,
    '{"kind":"experiment","ref":"MogSort S-003 smallest-disagreement fixtures (reference 98 & 102 specimen)","label":"S-003 straddle specimen — reference vs mirror"}'::jsonb
  )
  on conflict (user_id, id) do nothing;
end;
$$;
