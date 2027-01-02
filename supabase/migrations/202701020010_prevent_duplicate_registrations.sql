-- Enforce one new registration per normalized email without deleting legacy duplicates.
begin;
lock table public.registrations in share row exclusive mode;

create table echo_private.registration_email_claims (
  email text primary key
);
alter table echo_private.registration_email_claims enable row level security;
revoke all on echo_private.registration_email_claims from public, anon, authenticated;
insert into echo_private.registration_email_claims(email)
  select distinct lower(btrim(email)) from public.registrations;
create index registrations_normalized_email_idx on public.registrations (lower(btrim(email)));

create function echo_private.claim_registration_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if lower(btrim(old.email)) = lower(btrim(new.email)) then return new; end if;
  end if;

  -- The primary key serializes concurrent requests, including different UUIDs.
  insert into echo_private.registration_email_claims(email)
    values (lower(btrim(new.email))) on conflict (email) do nothing;
  if not found then
    raise sqlstate '23505' using message = 'Registration email is already registered.';
  end if;
  return new;
end;
$$;

create function echo_private.release_registration_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if lower(btrim(old.email)) = lower(btrim(new.email)) then return null; end if;
  end if;
  -- Retain the claim until the last record in a legacy duplicate group is gone.
  delete from echo_private.registration_email_claims c
    where c.email = lower(btrim(old.email)) and not exists (
      select 1 from public.registrations r where lower(btrim(r.email)) = c.email
    );
  return null;
end;
$$;
revoke all on function echo_private.claim_registration_email() from public, anon, authenticated;
revoke all on function echo_private.release_registration_email() from public, anon, authenticated;

-- AFTER INSERT skips ON CONFLICT DO NOTHING retries; a failed claim rolls back
-- the new registration and any welcome queue entry in the same transaction.
create trigger registration_email_claim_after_write after insert or update of email on public.registrations
  for each row execute function echo_private.claim_registration_email();
create trigger registration_email_release_after_change after delete or update of email on public.registrations
  for each row execute function echo_private.release_registration_email();
commit;
