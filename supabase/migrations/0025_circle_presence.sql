begin;

create table public.circle_presence (
  circle_id uuid not null,
  user_id uuid not null,
  kind text not null check (kind in ('wellbeing', 'location')),
  shared_at timestamptz not null default now(),
  expires_at timestamptz not null,
  latitude double precision,
  longitude double precision,
  accuracy double precision,
  primary key (circle_id, user_id, kind),
  foreign key (circle_id, user_id) references public.circle_members(circle_id, user_id) on delete cascade,
  check (
    (kind = 'wellbeing' and latitude is null and longitude is null and accuracy is null)
    or
    (kind = 'location' and latitude is not null and longitude is not null and accuracy is not null
      and latitude between -90 and 90 and longitude between -180 and 180
      and accuracy between 0 and 40075000)
  )
);

create index circle_presence_expiry_idx on public.circle_presence (expires_at);

alter table public.circle_presence enable row level security;
revoke all on public.circle_presence from public, anon, authenticated;
grant select on public.circle_presence to authenticated;

create policy circle_presence_read on public.circle_presence
  for select to authenticated
  using (expires_at > now() and public.is_circle_member(circle_id));

create function public.share_circle_presence(
  p_circle_id uuid, p_kind text, p_latitude double precision default null,
  p_longitude double precision default null, p_accuracy double precision default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
begin
  if not public.is_circle_member(p_circle_id) then
    raise exception 'circle_membership_required' using errcode = '42501';
  end if;

  insert into public.circle_presence (circle_id, user_id, kind, shared_at, expires_at, latitude, longitude, accuracy)
  values (
    p_circle_id, v_user, p_kind, v_now,
    v_now + case when p_kind = 'location' then interval '1 hour' else interval '24 hours' end,
    p_latitude, p_longitude, p_accuracy
  )
  on conflict (circle_id, user_id, kind) do update set
    shared_at = excluded.shared_at, expires_at = excluded.expires_at,
    latitude = excluded.latitude, longitude = excluded.longitude, accuracy = excluded.accuracy;
end;
$$;

create function public.stop_sharing_circle_location(p_circle_id uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.circle_presence where circle_id = p_circle_id and user_id = auth.uid() and kind = 'location';
$$;

revoke all on function public.share_circle_presence(uuid,text,double precision,double precision,double precision) from public, anon;
revoke all on function public.stop_sharing_circle_location(uuid) from public, anon;
grant execute on function public.share_circle_presence(uuid,text,double precision,double precision,double precision) to authenticated;
grant execute on function public.stop_sharing_circle_location(uuid) to authenticated;

select cron.schedule('circle-presence-expiry', '*/10 * * * *',
  'delete from public.circle_presence where expires_at <= now()');

commit;
