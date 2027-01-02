-- Apply after 202612310005_user_roles.sql. Existing admin credentials are preserved.
begin;

alter table echo_private.admin_credentials
  add column if not exists registration_id uuid references public.registrations(id) on delete cascade;
alter table echo_private.admin_credentials add column if not exists password_version bigint not null default 1;
alter table echo_private.admin_sessions add column if not exists credential_version bigint not null default 1;
alter table echo_private.admin_sessions drop constraint if exists admin_sessions_username_fkey;
alter table echo_private.admin_sessions add constraint admin_sessions_username_fkey
  foreign key (username) references echo_private.admin_credentials(username) on update cascade on delete cascade;
create unique index if not exists admin_credentials_registration_id_idx
  on echo_private.admin_credentials(registration_id);

create or replace function echo_private.require_admin(p_token text)
returns text language plpgsql security definer set search_path = '' as $$
declare actor text;
begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then
    raise sqlstate '28000' using message = 'Administrator login required.';
  end if;
  select s.username into actor from echo_private.admin_sessions s
    join echo_private.admin_credentials a on a.username = s.username
    left join public.registrations r on r.id = a.registration_id
    where s.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and s.expires_at > clock_timestamp() and a.role = 'admin'
      and s.credential_version = a.password_version
      and ((a.registration_id is null and a.username = 'admin') or r.role = 'admin');
  if actor is null then raise sqlstate '28000' using message = 'Administrator session expired.'; end if;
  return actor;
end;
$$;
revoke all on function echo_private.require_admin(text) from public, anon, authenticated;

create or replace function public.echo_admin_login(p_username text, p_password text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  account echo_private.admin_credentials%rowtype;
  session_token text;
  expiry timestamptz;
  allowed boolean;
begin
  if p_username is null or char_length(p_username) > 254 or p_password is null or octet_length(p_password) > 72 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  select * into account from echo_private.admin_credentials where username = lower(btrim(p_username)) for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'invalid'); end if;
  if account.blocked_until > clock_timestamp() then return jsonb_build_object('ok', false, 'error', 'locked'); end if;
  if account.blocked_until is not null then account.failed_attempts := 0; end if;
  allowed := account.role = 'admin' and (
    (account.registration_id is null and account.username = 'admin') or
    exists (select 1 from public.registrations where id = account.registration_id and role = 'admin')
  );
  if not allowed or extensions.crypt(p_password, account.password_hash) is distinct from account.password_hash then
    update echo_private.admin_credentials set failed_attempts = account.failed_attempts + 1,
      blocked_until = case when account.failed_attempts + 1 >= 5 then clock_timestamp() + interval '15 minutes' else null end
      where username = account.username;
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  update echo_private.admin_credentials set failed_attempts = 0, blocked_until = null where username = account.username;
  delete from echo_private.admin_sessions where expires_at <= clock_timestamp();
  session_token := encode(extensions.gen_random_bytes(32), 'hex');
  expiry := clock_timestamp() + interval '8 hours';
  insert into echo_private.admin_sessions(token_hash, username, expires_at, credential_version)
    values (encode(extensions.digest(session_token, 'sha256'), 'hex'), account.username, expiry, account.password_version);
  return jsonb_build_object('ok', true, 'token', session_token, 'expiresAt', expiry);
end;
$$;

create or replace function public.echo_admin_set_password(p_token text, p_registration_id uuid, p_password text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor text;
  target public.registrations%rowtype;
  login_email text;
  self_change boolean;
begin
  actor := echo_private.require_admin(p_token);
  if p_password is null or char_length(p_password) < 12 or octet_length(p_password) > 72 or p_password !~ '[^[:space:]]' then
    raise sqlstate '22023' using message = 'Use at least 12 characters and at most 72 UTF-8 bytes for the password.';
  end if;
  select * into target from public.registrations where id = p_registration_id for update;
  if not found then raise sqlstate 'P0002' using message = 'Registration not found.'; end if;
  if target.role <> 'admin' then raise sqlstate '22023' using message = 'Promote this record to admin before creating a password.'; end if;
  login_email := lower(btrim(target.email));
  if exists (select 1 from echo_private.admin_credentials where username = login_email and registration_id is distinct from target.id) then
    raise sqlstate '23505' using message = 'An administrator login already uses this email.';
  end if;
  select exists (select 1 from echo_private.admin_credentials where username = actor and registration_id = target.id) into self_change;
  -- Resetting a password revokes all sessions belonging to the affected account.
  delete from echo_private.admin_sessions where username in (
    select username from echo_private.admin_credentials where registration_id = target.id
  );
  insert into echo_private.admin_credentials as credentials(username, password_hash, role, registration_id)
    values (login_email, extensions.crypt(p_password, extensions.gen_salt('bf', 12)), 'admin', target.id)
    on conflict (registration_id) do update set username = excluded.username, password_hash = excluded.password_hash,
      role = 'admin', failed_attempts = 0, blocked_until = null, password_version = credentials.password_version + 1;
  return jsonb_build_object('id', target.id, 'username', login_email, 'sessionRevoked', self_change);
end;
$$;

create or replace function public.echo_admin_set_role(p_token text, p_registration_id uuid, p_role text)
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

revoke all on all tables in schema echo_private from public, anon, authenticated;
revoke all on function public.echo_admin_login(text, text) from public, anon, authenticated;
revoke all on function public.echo_admin_set_password(text, uuid, text) from public, anon, authenticated;
revoke all on function public.echo_admin_set_role(text, uuid, text) from public, anon, authenticated;
grant execute on function public.echo_admin_login(text, text) to anon, authenticated;
grant execute on function public.echo_admin_set_password(text, uuid, text) to anon, authenticated;
grant execute on function public.echo_admin_set_role(text, uuid, text) to anon, authenticated;
commit;
