begin;

create or replace function echo_private.registration_greeting_name(p_nickname text, p_first_name text, p_last_name text)
returns text language sql immutable set search_path = '' as $$
  select coalesce(
    nullif(regexp_replace(p_nickname, '^[[:space:]]+|[[:space:]]+$', '', 'g'), ''),
    concat_ws(' ', nullif(btrim(p_first_name), ''), nullif(btrim(p_last_name), ''))
  );
$$;
revoke all on function echo_private.registration_greeting_name(text, text, text) from public, anon, authenticated;

create or replace function echo_private.queue_registration_welcome()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into echo_private.registration_welcome_emails(registration_id, email, name)
    values (new.id, new.email, echo_private.registration_greeting_name(new.nickname, new.first_name, new.last_name));
  return new;
end;
$$;

-- Refresh only jobs that have never been attempted, preserving retry payloads.
update echo_private.registration_welcome_emails q
  set name = echo_private.registration_greeting_name(r.nickname, r.first_name, r.last_name)
  from public.registrations r
  where q.registration_id = r.id and q.attempts = 0 and q.sent_at is null;

commit;
