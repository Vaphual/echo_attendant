-- Run once in the Supabase SQL Editor after deploying register and migration 008.
-- First enable pg_cron and pg_net in Database > Extensions, and create Vault
-- secrets echo_project_url and echo_server_key (see README). No secrets go here.
do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'echo_project_url')
    or not exists (select 1 from vault.decrypted_secrets where name = 'echo_server_key') then
    raise exception 'Create echo_project_url and echo_server_key in Supabase Vault first.';
  end if;
end;
$$;

select cron.schedule('echo-welcome-retries', '* * * * *', $job$
  select net.http_post(
    url := rtrim((select decrypted_secret from vault.decrypted_secrets where name = 'echo_project_url'), '/') || '/functions/v1/register',
    headers := jsonb_build_object('Content-Type', 'application/json', 'apikey',
      (select decrypted_secret from vault.decrypted_secrets where name = 'echo_server_key')),
    body := '{"retryPending":true}'::jsonb,
    timeout_milliseconds := 120000
  )
  where exists (
    select 1 from echo_private.registration_welcome_emails
      where sent_at is null and (lease_until is null or lease_until < clock_timestamp())
        and (first_attempt_at is null or first_attempt_at > clock_timestamp() - interval '23 hours')
  );
$job$);
