-- Retire the obsolete Strategy Lab cache after consumers moved to the canonical archive.
-- Refuse to discard data on any installation where this cache was populated.
do $$
begin
  if to_regclass('public.mogmine_bars_1m') is not null then
    lock table public.mogmine_bars_1m in access exclusive mode;
    if exists (select 1 from public.mogmine_bars_1m) then
      raise exception 'Review populated public.mogmine_bars_1m before retiring it';
    end if;
    drop table public.mogmine_bars_1m;
  end if;
end;
$$;
