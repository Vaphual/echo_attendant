-- Run this entire file in the ECHO Supabase SQL Editor after registration setup.
-- Safe to run again: existing credentials and registrations are preserved.
begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists echo_private;
revoke all on schema echo_private from public, anon, authenticated;

create table if not exists echo_private.admin_credentials (
  username text primary key,
  password_hash text not null,
  failed_attempts integer not null default 0,
  blocked_until timestamptz
);
create table if not exists echo_private.admin_sessions (
  token_hash text primary key,
  username text not null references echo_private.admin_credentials(username) on delete cascade,
  expires_at timestamptz not null
);
alter table echo_private.admin_credentials enable row level security;
alter table echo_private.admin_sessions enable row level security;
revoke all on all tables in schema echo_private from public, anon, authenticated;

-- Bcrypt hash of the administrator password; no plaintext password is shipped.
insert into echo_private.admin_credentials(username, password_hash)
values ('admin', '$2a$12$bUqxYy4RFqQ.a1G35oCSyOwjdU.ePjJi63ewEwTL4zy.TOo25Gat6') on conflict (username) do nothing;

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
  if p_username is distinct from account.username or p_password is null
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
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then
    raise sqlstate '28000' using message = 'Administrator login required.';
  end if;
  if not exists (select 1 from echo_private.admin_sessions where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and expires_at > clock_timestamp()) then
    raise sqlstate '28000' using message = 'Administrator session expired.';
  end if;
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

create or replace function public.echo_admin_logout(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_token ~ '^[a-f0-9]{64}$' then
    delete from echo_private.admin_sessions where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.echo_admin_login(text, text) from public, anon, authenticated;
revoke all on function public.echo_admin_registrations(text, text, integer) from public, anon, authenticated;
revoke all on function public.echo_admin_logout(text) from public, anon, authenticated;
grant execute on function public.echo_admin_login(text, text) to anon, authenticated;
grant execute on function public.echo_admin_registrations(text, text, integer) to anon, authenticated;
grant execute on function public.echo_admin_logout(text) to anon, authenticated;
commit;
