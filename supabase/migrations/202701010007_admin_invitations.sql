-- Apply after migration 006. Email delivery is handled by the admin-invitations Edge Function.
begin;
create table if not exists echo_private.admin_invitations (
  registration_id uuid primary key references public.registrations(id) on delete cascade,
  token_hash text not null unique,
  email text not null,
  credential_version bigint not null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  used_at timestamptz,
  delivery text not null default 'pending' check (delivery in ('pending', 'sent', 'failed'))
);
alter table echo_private.admin_invitations enable row level security;
revoke all on echo_private.admin_invitations from public, anon, authenticated;
create or replace function echo_private.change_role(p_token text, p_registration_id uuid, p_role text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor text;
  previous text;
  self_change boolean;
begin
  actor := echo_private.require_admin(p_token);
  if p_role is null or p_role not in ('admin', 'member') then raise sqlstate '22023' using message = 'Role must be admin or member.'; end if;
  select role into previous from public.registrations where id = p_registration_id for update;
  if not found then raise sqlstate 'P0002' using message = 'Registration not found.'; end if;
  select exists (select 1 from echo_private.admin_credentials where username = actor and registration_id = p_registration_id) into self_change;
  if previous <> p_role then
    update public.registrations set role = p_role where id = p_registration_id;
    update echo_private.admin_credentials set role = p_role, failed_attempts = 0, blocked_until = null, password_version = password_version + 1 where registration_id = p_registration_id;
    if p_role = 'member' then
      delete from echo_private.admin_sessions where username in (select username from echo_private.admin_credentials where registration_id = p_registration_id);
    end if;
    insert into echo_private.role_changes(registration_id, previous_role, new_role, changed_by)
      values (p_registration_id, previous, p_role, actor);
  end if;
  return jsonb_build_object('id', p_registration_id, 'role', p_role, 'sessionRevoked', self_change and p_role = 'member');
end;
$$;


-- Browser callers can demote. Promotions must use the email service.
create or replace function public.echo_admin_set_role(p_token text, p_registration_id uuid, p_role text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  perform echo_private.require_admin(p_token);
  if p_role is null or p_role not in ('admin','member') then
    raise sqlstate '22023' using message = 'Role must be admin or member.';
  end if;
  if p_role = 'admin' then
    raise sqlstate '22023' using message = 'Use the administrator invitation service to promote a record.';
  end if;
  result := echo_private.change_role(p_token, p_registration_id, p_role);
  delete from echo_private.admin_invitations where registration_id = p_registration_id;
  return result;
end;
$$;

-- Only the Edge Function's server credential can prepare or mark an email.
-- The custom administrator session is still required; the service key alone is insufficient.
create or replace function public.echo_admin_prepare_invitation(p_token text, p_registration_id uuid, p_invitation_token text, p_promote boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare target public.registrations%rowtype; version bigint; previous_invite echo_private.admin_invitations%rowtype;
begin
  perform echo_private.require_admin(p_token);
  if p_invitation_token is null or p_invitation_token !~ '^[a-f0-9]{64}$' then
    raise sqlstate '22023' using message = 'Invalid invitation token.';
  end if;
  select * into target from public.registrations where id = p_registration_id for update;
  if not found then raise sqlstate 'P0002' using message = 'Registration not found.'; end if;
  if target.role <> 'admin' and p_promote is not true then
    raise sqlstate '22023' using message = 'Promote this record before inviting.';
  end if;
  if exists (select 1 from echo_private.admin_credentials where username = lower(btrim(target.email)) and registration_id is distinct from target.id) then
    raise sqlstate '23505' using message = 'An administrator login already uses this email.';
  end if;
  select * into previous_invite from echo_private.admin_invitations where registration_id = target.id;
  if previous_invite.created_at > clock_timestamp() - interval '60 seconds' then
    raise sqlstate 'P0001' using message = 'Wait one minute before sending another invitation.';
  end if;
  if target.role <> 'admin' then perform echo_private.change_role(p_token, target.id, 'admin'); end if;
  select password_version into version from echo_private.admin_credentials where registration_id = target.id;
  insert into echo_private.admin_invitations(registration_id, token_hash, email, credential_version, expires_at)
    values (target.id, encode(extensions.digest(p_invitation_token,'sha256'),'hex'), lower(btrim(target.email)), coalesce(version,0), clock_timestamp() + interval '24 hours')
    on conflict(registration_id) do update set token_hash = excluded.token_hash, email = excluded.email,
      credential_version = excluded.credential_version, created_at = clock_timestamp(), expires_at = excluded.expires_at,
      used_at = null, delivery = 'pending';
  return jsonb_build_object('id',target.id,'role','admin','email',lower(btrim(target.email)));
end;
$$;

create or replace function public.echo_admin_mark_invitation(p_invitation_token text, p_sent boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update echo_private.admin_invitations set delivery = case when p_sent then 'sent' else 'failed' end
    where token_hash = encode(extensions.digest(p_invitation_token,'sha256'),'hex');
end;
$$;

-- A GET never consumes the invitation. Password creation is an explicit, atomic POST.
create or replace function public.echo_admin_accept_invitation(p_invitation_token text, p_password text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare invitation echo_private.admin_invitations%rowtype; target public.registrations%rowtype; target_id uuid; version bigint;
begin
  if p_invitation_token is null or p_invitation_token !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok',false,'error','invalid');
  end if;
  select registration_id into target_id from echo_private.admin_invitations
    where token_hash = encode(extensions.digest(p_invitation_token,'sha256'),'hex');
  if target_id is null then return jsonb_build_object('ok',false,'error','invalid'); end if;
  -- Lock in the same order as promotion/reset, so simultaneous claims cannot reuse a token.
  select * into target from public.registrations where id = target_id for update;
  select * into invitation from echo_private.admin_invitations where registration_id = target_id for update;
  select password_version into version from echo_private.admin_credentials where registration_id = target_id;
  if not found then version := 0; end if;
  if invitation.token_hash is distinct from encode(extensions.digest(p_invitation_token,'sha256'),'hex')
    or invitation.used_at is not null or invitation.expires_at <= clock_timestamp()
    or target.role is distinct from 'admin' or lower(btrim(target.email)) is distinct from invitation.email
    or coalesce(version,0) <> invitation.credential_version then
    return jsonb_build_object('ok',false,'error','invalid');
  end if;
  if p_password is null or char_length(p_password) < 12 or octet_length(p_password) > 72 or p_password !~ '[^[:space:]]' then
    raise sqlstate '22023' using message = 'Use at least 12 characters and at most 72 UTF-8 bytes for the password.';
  end if;
  if exists (select 1 from echo_private.admin_credentials where username = invitation.email and registration_id is distinct from target_id) then
    return jsonb_build_object('ok',false,'error','invalid');
  end if;
  delete from echo_private.admin_sessions where username in (select username from echo_private.admin_credentials where registration_id = target_id);
  insert into echo_private.admin_credentials as credentials(username,password_hash,role,registration_id)
    values (invitation.email,extensions.crypt(p_password,extensions.gen_salt('bf',12)),'admin',target_id)
    on conflict(registration_id) do update set username = excluded.username, password_hash = excluded.password_hash,
      role = 'admin', failed_attempts = 0, blocked_until = null, password_version = credentials.password_version + 1;
  update echo_private.admin_invitations set used_at = clock_timestamp() where registration_id = target_id;
  return jsonb_build_object('ok',true,'username',invitation.email);
end;
$$;
revoke all on function echo_private.change_role(text,uuid,text) from public, anon, authenticated, service_role;
revoke all on function public.echo_admin_prepare_invitation(text,uuid,text,boolean) from public, anon, authenticated;
revoke all on function public.echo_admin_mark_invitation(text,boolean) from public, anon, authenticated;
revoke all on function public.echo_admin_accept_invitation(text,text) from public, anon, authenticated;
grant execute on function public.echo_admin_prepare_invitation(text,uuid,text,boolean) to service_role;
grant execute on function public.echo_admin_mark_invitation(text,boolean) to service_role;
grant execute on function public.echo_admin_accept_invitation(text,text) to anon, authenticated;
commit;
