-- Public registration intake; saved personal information is never readable by browser roles.
begin;

create table public.registrations (
  id uuid primary key,
  created_at timestamptz not null default now(),
  first_name text not null check (char_length(first_name) between 1 and 150 and first_name = btrim(first_name)),
  middle_name text check (char_length(middle_name) between 1 and 150 and middle_name = btrim(middle_name)),
  last_name text not null check (char_length(last_name) between 1 and 150 and last_name = btrim(last_name)),
  date_of_birth date not null check (date_of_birth >= date '1900-01-01' and date_of_birth <= current_date),
  phone text not null check (phone ~ '^\([0-9]{3}\) [0-9]{3}-[0-9]{4}$'),
  email text not null check (char_length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  street text not null check (char_length(street) between 1 and 150 and street = btrim(street)),
  apartment text check (char_length(apartment) between 1 and 150 and apartment = btrim(apartment)),
  city text not null check (char_length(city) between 1 and 150 and city = btrim(city)),
  state text not null check (char_length(state) between 1 and 150 and state = btrim(state)),
  zip text not null check (char_length(zip) between 2 and 12 and zip = btrim(zip)),
  country text not null check (country ~ '^[A-Z]{2}$'),
  constraint valid_postal_code check (
    (country = 'US' and zip ~ '^[0-9]{5}(-[0-9]{4})?$') or
    (country <> 'US' and zip ~ '^[[:alnum:]][[:alnum:] -]{1,11}$')
  )
);

alter table public.registrations enable row level security;
revoke all on public.registrations from public, anon, authenticated;
grant all on public.registrations to service_role;
comment on table public.registrations is 'ECHO registration records. Browser roles have no table access; the intake function is the only public write path.';

create function public.submit_registration(p_registration jsonb, p_request_id uuid)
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

  if p_registration - array['firstName', 'middleName', 'lastName', 'dateOfBirth', 'phone', 'email', 'street', 'apartment', 'city', 'state', 'zip', 'country'] <> '{}'::jsonb
    or exists (select 1 from jsonb_each(p_registration) as entry where jsonb_typeof(entry.value) <> 'string') then
    raise sqlstate '22023' using message = 'Invalid registration fields.';
  end if;

  dob := p_registration ->> 'dateOfBirth';
  if dob is null or dob !~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' then
    raise sqlstate '22023' using message = 'Invalid date of birth.';
  end if;

  incoming.id := p_request_id;
  incoming.first_name := btrim(p_registration ->> 'firstName');
  incoming.middle_name := nullif(btrim(p_registration ->> 'middleName'), '');
  incoming.last_name := btrim(p_registration ->> 'lastName');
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
  if (to_jsonb(existing) - 'created_at') is distinct from (to_jsonb(incoming) - 'created_at') then
    raise sqlstate '23505' using message = 'This request ID has already been used.';
  end if;
  return jsonb_build_object('id', p_request_id);
end;
$$;

revoke all on function public.submit_registration(jsonb, uuid) from public;
grant usage on schema public to anon, authenticated;
grant execute on function public.submit_registration(jsonb, uuid) to anon, authenticated, service_role;
comment on function public.submit_registration(jsonb, uuid) is 'Validated write-only registration intake. Returns only the caller-supplied request ID. No personal information is returned.';

commit;
