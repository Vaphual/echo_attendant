-- ECHO registration setup repair.
-- Run this entire file in your ECHO project's Supabase SQL Editor.
-- Safe to run again. Existing registrations are preserved.
begin;

alter table public.registrations add column if not exists nickname text;
alter table public.registrations add column if not exists role text not null default 'member';

do $repair$
begin
  if not exists (select 1 from pg_catalog.pg_constraint where conrelid = 'public.registrations'::regclass and conname = 'registrations_role_check') then
    alter table public.registrations add constraint registrations_role_check check (role in ('admin', 'member'));
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.registrations'::regclass
      and conname = 'registrations_nickname_check'
  ) then
    alter table public.registrations
      add constraint registrations_nickname_check
      check (nickname is null or (char_length(nickname) between 1 and 150 and nickname = btrim(nickname))) not valid;
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.registrations'::regclass
      and conname = 'registration_nickname_required'
  ) then
    alter table public.registrations
      add constraint registration_nickname_required
      check (nickname is not null and nickname ~ '[^[:space:]]') not valid;
  end if;
end;
$repair$;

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
grant all on public.registrations to service_role;
revoke all on function public.submit_registration(jsonb, uuid) from public;
grant usage on schema public to anon, authenticated;
grant execute on function public.submit_registration(jsonb, uuid) to anon, authenticated, service_role;

commit;
