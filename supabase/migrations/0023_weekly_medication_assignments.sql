begin;

alter table public.medications add column assigned_by_weekday jsonb not null default '{}';

create function public.save_medication_with_weekly_assignments(
  p_circle_id uuid, p_medication_id uuid, p_name text, p_dosage text,
  p_instructions text, p_assigned_to uuid, p_times time[], p_days int[], p_weekly jsonb
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  med_id uuid;
begin
  if jsonb_typeof(p_weekly) is distinct from 'object' then
    raise exception 'invalid_weekly_assignments';
  end if;
  if exists (
    select 1 from jsonb_each(p_weekly) as assignment(day, person)
    where assignment.day !~ '^[1-7]$'
       or not (assignment.day = any(select unnest(p_days)::text))
       or jsonb_typeof(assignment.person) <> 'string'
  ) then raise exception 'invalid_weekly_assignments'; end if;

  med_id := public.save_medication_with_schedules(
    p_circle_id, p_medication_id, p_name, p_dosage, p_instructions, p_assigned_to, p_times, p_days
  );
  update public.medications set assigned_by_weekday = p_weekly
    where id = med_id and circle_id = p_circle_id;
  return med_id;
end;
$$;
revoke all on function public.save_medication_with_weekly_assignments(uuid,uuid,text,text,text,uuid,time[],int[],jsonb)
  from public, anon;
grant execute on function public.save_medication_with_weekly_assignments(uuid,uuid,text,text,text,uuid,time[],int[],jsonb)
  to authenticated;

create function public.validate_weekly_medication_assignments()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if jsonb_typeof(new.assigned_by_weekday) is distinct from 'object' then
    raise exception 'invalid_weekly_assignments';
  end if;
  if exists (
    select 1 from jsonb_each_text(new.assigned_by_weekday) as assignment(day, person)
    where assignment.day !~ '^[1-7]$' or assignment.person is null
       or (assignment.person <> '' and not exists (
          select 1 from public.circle_members m
          where m.circle_id = new.circle_id and m.user_id::text = assignment.person
       ))
  ) then raise exception 'invalid_weekly_assignments'; end if;
  return new;
end;
$$;
revoke all on function public.validate_weekly_medication_assignments() from public, anon, authenticated;
create trigger medications_validate_weekly_assignments
  before insert or update of assigned_by_weekday, circle_id on public.medications
  for each row execute function public.validate_weekly_medication_assignments();

create or replace function carecircle_private.run_medication_reminder_sweep(p_now timestamptz)
returns void
language plpgsql set search_path = ''
as $$
declare
  v_today date := (p_now at time zone 'Europe/Madrid')::date;
  v_midnight timestamptz := v_today::timestamp at time zone 'Europe/Madrid';
begin
  -- Eligibility and the deduplication date follow the Madrid calendar.
  -- Convert the occurrence to an instant before adding elapsed minutes.
  perform public.push_notification(
    cm.user_id, m.circle_id, 'med_missed',
    jsonb_build_object('med', m.name, 'time', to_char(s.time_of_day, 'HH24:MI'))
      || case when alert.minutes = 90 then '{"escalated": true}'::jsonb else '{}'::jsonb end,
    'med:' || s.id || ':' || occurrence.due_date || ':' || alert.minutes || ':' || cm.user_id
  )
  from public.medication_schedules s
  join public.medications m on m.id = s.medication_id and m.active
  join public.circle_members cm on cm.circle_id = m.circle_id
  cross join (values (v_today - 1), (v_today)) occurrence(due_date)
  cross join (values (45), (90)) alert(minutes)
  cross join lateral (
    select (occurrence.due_date + s.time_of_day) at time zone 'Europe/Madrid' as due_at
  ) occurrence_time
  cross join lateral (
    select occurrence_time.due_at + make_interval(mins => alert.minutes) as deadline
  ) timing
  cross join lateral (
    select case
      when m.assigned_by_weekday ? extract(isodow from occurrence.due_date)::int::text
      then nullif(m.assigned_by_weekday ->> extract(isodow from occurrence.due_date)::int::text, '')
      else m.assigned_to::text
    end as member_id
  ) responsible
  where occurrence_time.due_at >= coalesce(s.effective_at, m.created_at)
    and occurrence_time.due_at < coalesce(s.retired_at, 'infinity'::timestamptz)
    and s.days_of_week @> array[extract(isodow from occurrence.due_date)::int]
    and timing.deadline >= v_midnight
    and timing.deadline <= p_now
    and (
      (alert.minutes = 45 and (responsible.member_id is null or cm.user_id::text = responsible.member_id
        or not exists (select 1 from public.circle_members current_member
          where current_member.circle_id = m.circle_id and current_member.user_id::text = responsible.member_id)))
      or (alert.minutes = 90 and cm.role = 'coordinator')
    )
    and not exists (
      select 1 from public.medication_logs l
      where l.schedule_id = s.id and l.due_date = occurrence.due_date
    );
end;
$$;
revoke execute on function carecircle_private.run_medication_reminder_sweep(timestamptz)
  from public, anon, authenticated, service_role;

commit;
