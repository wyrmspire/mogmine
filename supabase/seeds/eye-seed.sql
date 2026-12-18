-- EYE seed (docs/47): the four real items awaiting Chris's judgment on
-- 2026-12-18, filed by the lanes that produced them. Run AFTER the EYE
-- migration (20261218070000_mogmine_eye.sql) is applied, in the SQL editor
-- or with the service role — never as part of the migration itself.
-- Idempotent: re-running inserts nothing twice. The owner is PINNED to
-- Chris's Proton login (7900dd36-3527-4405-b92e-a52ab103b950): Chris
-- decided 2026-12-18 that his Proton login owns his EYE items, and
-- mogmine_allowed_users legitimately holds two rows (the Gmail dev login
-- plus Proton), so counting rows can never select the owner. The script
-- refuses to run when the pinned owner is not an allowed user.
--
-- All four artifacts start as REFERENCES (repo + commit + what the picture
-- is). The v1.1 block at the bottom points the two picture_verdict items at
-- the specimen PNGs once they are uploaded through the docs/35 attachment
-- pipeline (scripts/eye-seed-images.mjs, after the v1.1 PR deploys).

do $$
declare
  v_owner uuid := '7900dd36-3527-4405-b92e-a52ab103b950';
begin
  if not exists (select 1 from public.mogmine_allowed_users where user_id = v_owner) then
    raise exception 'eye seed owner % is not a mogmine_allowed_users row', v_owner;
  end if;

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

-- v1.1 picture pipeline (docs/47): point the two picture_verdict seeds at
-- the specimen PNGs. The upload flow names objects <owner>/<attachment id>.png,
-- so with the fixed attachment ids below the storage paths are deterministic
-- and this update is idempotent. Run AFTER scripts/eye-seed-images.mjs has
-- uploaded the four PNGs (owner_type eye_items); until an object exists at
-- its path, the card honestly says the picture isn't viewable yet.
do $$
declare
  v_owner uuid := '7900dd36-3527-4405-b92e-a52ab103b950';
begin
  if not exists (select 1 from public.mogmine_allowed_users where user_id = v_owner) then
    raise exception 'eye seed images owner % is not a mogmine_allowed_users row', v_owner;
  end if;

  update public.mogmine_eye_items
  set artifact = artifact || jsonb_build_object('images', jsonb_build_array(
    jsonb_build_object('label', '2026-02-02 long — floored stop 19.50 pt',
      'storagePath', v_owner::text || '/e5400001-0000-4000-8000-000000000001.png'),
    jsonb_build_object('label', '2026-05-01 short — floored stop 27.50 pt',
      'storagePath', v_owner::text || '/e5400002-0000-4000-8000-000000000002.png'),
    jsonb_build_object('label', '2026-07-20 long — floored stop 17.50 pt',
      'storagePath', v_owner::text || '/e5400003-0000-4000-8000-000000000003.png')
  ))
  where user_id = v_owner and id = 'w54-floored-stops';

  update public.mogmine_eye_items
  set artifact = artifact || jsonb_build_object('images', jsonb_build_array(
    jsonb_build_object('label', '2026-04-08 long — corrected route picture, destination +6.25 pt',
      'storagePath', v_owner::text || '/e5500001-0000-4000-8000-000000000001.png')
  ))
  where user_id = v_owner and id = 'w55-route-picture-fix';
end;
$$;
