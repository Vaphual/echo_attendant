-- Apply after registration setup and 202612310004_admin_dashboard.sql.
-- Existing submissions become members; only valid admin sessions can change roles.
begin;

alter table public.registrations add column if not exists role text not null default 'member';
alter table echo_private.admin_credentials add column if not exists role text not null default 'admin';
do $roles$
begin
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'public.registrations'::regclass and conname = 'registrations_role_check') then
    alter table public.registrations add constraint registrations_role_check check (role in ('admin', 'member'));
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'echo_private.admin_credentials'::regclass and conname = 'admin_credentials_role_check') then
    alter table echo_private.admin_credentials add constraint admin_credentials_role_check check (role in ('admin', 'member'));
  end if;
end;
$roles$;

create table if not exists echo_private.role_changes (
  id bigint generated always as identity primary key,
  registration_id uuid not null,
  previous_role text not null,
  new_role text not null,
  changed_by text not null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table echo_private.role_changes enable row level security;
revoke all on echo_private.role_changes from public, anon, authenticated;
revoke all on all sequences in schema echo_private from public, anon, authenticated;

create or replace function echo_private.require_admin(p_token text)
returns text language plpgsql security definer set search_path = '' as $$
declare actor text;
begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then
    raise sqlstate '28000' using message = 'Administrator login required.';
  end if;
  select s.username into actor from echo_private.admin_sessions s
    join echo_private.admin_credentials a on a.username = s.username
    where s.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and s.expires_at > clock_timestamp() and a.role = 'admin';
  if actor is null then
    raise sqlstate '28000' using message = 'Administrator session expired.';
  end if;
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
begin
  select * into account from echo_private.admin_credentials where username = 'admin' for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'unavailable'); end if;
  if account.blocked_until > clock_timestamp() then
    return jsonb_build_object('ok', false, 'error', 'locked');
  end if;
  if account.blocked_until is not null then
    account.failed_attempts := 0;
  end if;
  if account.role <> 'admin' or p_username is distinct from account.username or p_password is null
    or octet_length(p_password) > 256
    or extensions.crypt(p_password, account.password_hash) is distinct from account.password_hash then
    update echo_private.admin_credentials
    set failed_attempts = account.failed_attempts + 1,
      blocked_until = case when account.failed_attempts + 1 >= 5 then clock_timestamp() + interval '15 minutes' else null end
    where username = account.username;
    -- Return instead of raising so failed-attempt accounting is committed.
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  update echo_private.admin_credentials set failed_attempts = 0, blocked_until = null where username = account.username;
  delete from echo_private.admin_sessions where expires_at <= clock_timestamp();
  session_token := encode(extensions.gen_random_bytes(32), 'hex');
  expiry := clock_timestamp() + interval '8 hours';
  insert into echo_private.admin_sessions(token_hash, username, expires_at)
  values (encode(extensions.digest(session_token, 'sha256'), 'hex'), account.username, expiry);
  return jsonb_build_object('ok', true, 'token', session_token, 'expiresAt', expiry);
end;
$$;

create or replace function public.echo_admin_registrations(p_token text, p_search text default '', p_page integer default 1)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  query text := left(coalesce(p_search, ''), 100);
  page_number integer := greatest(1, least(coalesce(p_page, 1), 100000));
  result jsonb;
  matching bigint;
  all_count bigint;
  today_count bigint;
  month_count bigint;
begin
  perform echo_private.require_admin(p_token);
  select count(*), count(*) filter (where created_at >= current_date),
    count(*) filter (where created_at >= date_trunc('month', current_date))
    into all_count, today_count, month_count from public.registrations;
  select count(*) into matching from public.registrations r
    where query = '' or concat_ws(' ', r.first_name, r.middle_name, r.last_name, r.nickname, r.email, r.phone, r.city) ilike '%' || query || '%';
  select coalesce(jsonb_agg(to_jsonb(records)), '[]'::jsonb) into result from (
    select r.* from public.registrations r
    where query = '' or concat_ws(' ', r.first_name, r.middle_name, r.last_name, r.nickname, r.email, r.phone, r.city) ilike '%' || query || '%'
    order by r.created_at desc, r.id desc limit 25 offset (page_number - 1) * 25
  ) records;
  return jsonb_build_object('records', result, 'total', matching, 'totalAll', all_count, 'today', today_count, 'thisMonth', month_count, 'page', page_number, 'pageSize', 25);
end;
$$;

create or replace function public.echo_admin_set_role(p_token text, p_registration_id uuid, p_role text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor text;
  previous text;
begin
  actor := echo_private.require_admin(p_token);
  if p_role is null or p_role not in ('admin', 'member') then
    raise sqlstate '22023' using message = 'Role must be admin or member.';
  end if;
  select role into previous from public.registrations where id = p_registration_id for update;
  if not found then raise sqlstate 'P0002' using message = 'Registration not found.'; end if;
  if previous <> p_role then
    update public.registrations set role = p_role where id = p_registration_id;
    insert into echo_private.role_changes(registration_id, previous_role, new_role, changed_by)
      values (p_registration_id, previous, p_role, actor);
  end if;
  return jsonb_build_object('id', p_registration_id, 'role', p_role);
end;
$$;

-- The public submission endpoint always assigns member and never accepts a role.
create or replace function public.submit_registration(p_registration jsonb, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  incoming public.registrations%rowtype;
  existing public.registrations%rowtype;
  dob text;
begin
  if p_request_id is null or p_registration is null or jsonb_typeof(p_registration) <> 'object'
    or octet_length(p_registration::text) > 16384 then
    raise sqlstate '22023' using message = 'Invalid registration.';
  end if;

  if p_registration - array['firstName', 'middleName', 'lastName', 'nickname', 'dateOfBirth', 'phone', 'email', 'street', 'apartment', 'city', 'state', 'zip', 'country'] <> '{}'::jsonb
    or exists (select 1 from jsonb_each(p_registration) as entry where jsonb_typeof(entry.value) <> 'string') then
    raise sqlstate '22023' using message = 'Invalid registration fields.';
  end if;

  if coalesce(p_registration ->> 'nickname', '') !~ '[^[:space:]]' then
    raise sqlstate '22023' using message = 'Nickname is required.';
  end if;

  dob := p_registration ->> 'dateOfBirth';
  if dob is null or dob !~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' then
    raise sqlstate '22023' using message = 'Invalid date of birth.';
  end if;

  incoming.id := p_request_id;
  incoming.first_name := btrim(p_registration ->> 'firstName');
  incoming.middle_name := nullif(btrim(p_registration ->> 'middleName'), '');
  incoming.last_name := btrim(p_registration ->> 'lastName');
  incoming.nickname := nullif(btrim(p_registration ->> 'nickname'), '');
  incoming.role := 'member';
  incoming.date_of_birth := make_date(substring(dob from 7 for 4)::integer, substring(dob from 1 for 2)::integer, substring(dob from 4 for 2)::integer);
  incoming.phone := p_registration ->> 'phone';
  incoming.email := btrim(p_registration ->> 'email');
  incoming.street := btrim(p_registration ->> 'street');
  incoming.apartment := nullif(btrim(p_registration ->> 'apartment'), '');
  incoming.city := btrim(p_registration ->> 'city');
  incoming.state := btrim(p_registration ->> 'state');
  incoming.zip := btrim(p_registration ->> 'zip');
  incoming.country := p_registration ->> 'country';
  incoming.created_at := now();

  insert into public.registrations select incoming.* on conflict (id) do nothing;

  -- Identical retries acknowledge the original save without producing duplicates.
  -- Reusing an ID with different data never overwrites or discloses a saved record.
  select * into existing from public.registrations where id = p_request_id;
  if (to_jsonb(existing) - 'created_at' - 'role') is distinct from (to_jsonb(incoming) - 'created_at' - 'role') then
    raise sqlstate '23505' using message = 'This request ID has already been used.';
  end if;
  return jsonb_build_object('id', p_request_id);
end;
$$;

alter table public.registrations enable row level security;
revoke all on public.registrations from public, anon, authenticated;
revoke all on function public.echo_admin_set_role(text, uuid, text) from public, anon, authenticated;
revoke all on function public.echo_admin_login(text, text) from public, anon, authenticated;
revoke all on function public.echo_admin_registrations(text, text, integer) from public, anon, authenticated;
revoke all on function public.submit_registration(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.echo_admin_set_role(text, uuid, text) to anon, authenticated;
grant execute on function public.echo_admin_login(text, text) to anon, authenticated;
grant execute on function public.echo_admin_registrations(text, text, integer) to anon, authenticated;
grant execute on function public.submit_registration(jsonb, uuid) to anon, authenticated, service_role;
commit;
