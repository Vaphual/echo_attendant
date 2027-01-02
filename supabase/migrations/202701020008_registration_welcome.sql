-- Queue the welcome message in the same transaction as a new registration.
begin;
create table echo_private.registration_welcome_emails (
  registration_id uuid primary key references public.registrations(id) on delete cascade,
  email text not null,
  name text not null,
  created_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  lease_until timestamptz,
  attempts integer not null default 0,
  sent_at timestamptz
);
alter table echo_private.registration_welcome_emails enable row level security;
revoke all on echo_private.registration_welcome_emails from public, anon, authenticated;

create function echo_private.queue_registration_welcome()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into echo_private.registration_welcome_emails(registration_id, email, name)
    values (new.id, new.email, coalesce(new.nickname, new.first_name));
  return new;
end;
$$;
revoke all on function echo_private.queue_registration_welcome() from public, anon, authenticated;
create trigger registration_welcome_after_insert after insert on public.registrations
  for each row execute function echo_private.queue_registration_welcome();

-- A lease prevents concurrent workers from sending the same job. The provider's
-- idempotency key covers a crash after sending but before recording acceptance.
-- Stop uncertain retries before Resend's 24-hour idempotency window expires.
create function public.echo_claim_registration_welcome(p_registration_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare job echo_private.registration_welcome_emails%rowtype;
begin
  select * into job from echo_private.registration_welcome_emails
    where sent_at is null
      and (p_registration_id is null or registration_id = p_registration_id)
      and (lease_until is null or lease_until < clock_timestamp())
      and (first_attempt_at is null or first_attempt_at > clock_timestamp() - interval '23 hours')
    order by created_at, registration_id for update skip locked limit 1;
  if not found then return null; end if;
  update echo_private.registration_welcome_emails
    set first_attempt_at = coalesce(first_attempt_at, clock_timestamp()),
        lease_until = clock_timestamp() + interval '1 minute', attempts = attempts + 1
    where registration_id = job.registration_id;
  return jsonb_build_object('id', job.registration_id, 'email', job.email, 'name', job.name, 'attempt', job.attempts + 1);
end;
$$;

create function public.echo_finish_registration_welcome(p_registration_id uuid, p_attempt integer)
returns void language sql security definer set search_path = '' as $$
  update echo_private.registration_welcome_emails set sent_at = clock_timestamp(), lease_until = null
    where registration_id = p_registration_id and attempts = p_attempt and sent_at is null;
$$;
revoke all on function public.echo_claim_registration_welcome(uuid) from public, anon, authenticated;
revoke all on function public.echo_finish_registration_welcome(uuid, integer) from public, anon, authenticated;
grant execute on function public.echo_claim_registration_welcome(uuid) to service_role;
grant execute on function public.echo_finish_registration_welcome(uuid, integer) to service_role;
commit;
