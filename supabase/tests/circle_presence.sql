begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000251', 'presence-owner@example.test'),
  ('00000000-0000-0000-0000-000000000252', 'presence-viewer@example.test'),
  ('00000000-0000-0000-0000-000000000253', 'presence-outsider@example.test');
insert into public.care_circles (id, name)
values ('00000000-0000-0000-0000-000000000254', 'Presence regression');
insert into public.circle_members (circle_id, user_id, role) values
  ('00000000-0000-0000-0000-000000000254', '00000000-0000-0000-0000-000000000251', 'coordinator'),
  ('00000000-0000-0000-0000-000000000254', '00000000-0000-0000-0000-000000000252', 'viewer');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000251', true);
select public.share_circle_presence('00000000-0000-0000-0000-000000000254', 'wellbeing');
select public.share_circle_presence('00000000-0000-0000-0000-000000000254', 'location', 1, 2, 10);
select public.share_circle_presence('00000000-0000-0000-0000-000000000254', 'location', 3, 4, 20);

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000252', true);
select public.stop_sharing_circle_location('00000000-0000-0000-0000-000000000254');
do $$
begin
  if (select count(*) from public.circle_presence where circle_id = '00000000-0000-0000-0000-000000000254') <> 2
    or not exists (select 1 from public.circle_presence where circle_id = '00000000-0000-0000-0000-000000000254'
      and kind = 'location' and latitude = 3 and expires_at - shared_at = interval '1 hour') then
    raise exception 'Current circle member cannot see the latest sharing';
  end if;
  begin
    perform public.share_circle_presence('00000000-0000-0000-0000-000000000254', 'location', 100, 4, 20);
    raise exception 'Invalid coordinates accepted';
  exception when check_violation then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000253', true);
do $$
begin
  if exists (select 1 from public.circle_presence where circle_id = '00000000-0000-0000-0000-000000000254') then
    raise exception 'Outsider can read circle presence';
  end if;
  begin
    perform public.share_circle_presence('00000000-0000-0000-0000-000000000254', 'wellbeing');
    raise exception 'Outsider can share to circle';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
update public.circle_presence set expires_at = now() - interval '1 second'
where circle_id = '00000000-0000-0000-0000-000000000254' and kind = 'location';
delete from public.circle_members where circle_id = '00000000-0000-0000-0000-000000000254'
  and user_id = '00000000-0000-0000-0000-000000000252';

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000252', true);
do $$
begin
  if exists (select 1 from public.circle_presence where circle_id = '00000000-0000-0000-0000-000000000254') then
    raise exception 'Former member can read circle presence';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000251', true);
do $$
begin
  if exists (select 1 from public.circle_presence where circle_id = '00000000-0000-0000-0000-000000000254' and kind = 'location')
    or not exists (select 1 from public.circle_presence where circle_id = '00000000-0000-0000-0000-000000000254'
      and kind = 'wellbeing' and latitude is null and expires_at - shared_at = interval '24 hours') then
    raise exception 'Expiry or wellbeing visibility failed';
  end if;
end;
$$;

select public.share_circle_presence('00000000-0000-0000-0000-000000000254', 'location', 1, 2, 10);
select public.stop_sharing_circle_location('00000000-0000-0000-0000-000000000254');
do $$
begin
  if exists (select 1 from public.circle_presence where circle_id = '00000000-0000-0000-0000-000000000254' and kind = 'location') then
    raise exception 'Revoked location remains visible';
  end if;
end;
$$;

rollback;
