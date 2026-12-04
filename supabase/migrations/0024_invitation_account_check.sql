begin;

-- Keep the invitation address private. This check is advisory: acceptance
-- still verifies the authenticated address and consumes the invitation atomically.
create function public.check_invitation_account(p_token text, p_email text default null)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select case
      when i.email is null then 'unrestricted'
      when p_email is not null then
        case when lower(btrim(p_email)) = lower(i.email) then 'match' else 'mismatch' end
      when u.id is null then 'sign_in'
      when lower(u.email) is distinct from lower(i.email) then 'mismatch'
      when u.email_confirmed_at is null then 'unconfirmed'
      else 'match'
    end
    from public.invitations i
    left join auth.users u on u.id = auth.uid()
    where i.token = p_token and i.accepted_at is null and i.expires_at > now()
  ), 'invalid');
$$;
revoke all on function public.check_invitation_account(text, text) from public;
grant execute on function public.check_invitation_account(text, text) to anon, authenticated;

commit;
