# ECHO registration

A responsive ECHO registration form built with Vite, React, TypeScript, Tailwind CSS, shadcn/ui-style Radix components, Lucide, React Hook Form, and Zod. The supplied ECHO logo and monochrome theme are preserved.

**All new submissions use Supabase. There is no local JSON database fallback.** Project credentials must be configured and the database migration applied before a submission can succeed. An unconfigured app keeps the entered information and explains that registration is unavailable.

## Supabase setup

1. Create the **ECHO** project in your Supabase account.
2. Apply the SQL files in `supabase/migrations/` in filename order, either through the connected Supabase tools or the dashboard SQL Editor. Run only migrations that have not already been applied: [add the nickname column](supabase/migrations/202612310002_add_registration_nickname.sql), then [require a nickname for new submissions](supabase/migrations/202612310003_require_registration_nickname.sql). The latest migration preserves existing records without inventing nicknames for older entries.
3. Copy `.env.example` to `.env.local` and set the project URL and **publishable** API key from the project’s Connect dialog / API Keys settings:

   ```dotenv
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_PUBLIC_KEY
   ```

4. Restart Vite after changing environment variables. Set the same two variables in the production hosting build environment, then rebuild and deploy.

Only the publishable key belongs in browser code. Never place a Supabase secret key, service-role key, database password, or management access token in any `VITE_*` variable. The application deliberately rejects secret keys in this configuration.

## Existing project rejects the Nickname field

If the app can reach Supabase but the database returns `22023` / `Invalid registration fields.`, the project is still using the original intake function. Open [repair_registration_setup.sql](supabase/repair_registration_setup.sql), copy its entire contents into the ECHO project's SQL Editor, and run it. It adds the required nickname support, updates the intake function, and preserves existing registrations and access restrictions. It is safe to run more than once and also works when some or all nickname migrations have already been applied.

## Run locally

Use Node.js 22.12+ (or a current supported LTS) and npm.

```sh
cd attendent # skip if already inside the app
npm install
cp .env.example .env.local # fill in the project values before submitting
npm run dev
```

Open http://127.0.0.1:5173. Vite serves only the website; requests go directly to the configured Supabase project over HTTPS. There is no local API process to start.

## Admin dashboard

Open `/admin` to sign in and view registrations, search records, inspect details, and sign out. Apply [202612310004_admin_dashboard.sql](supabase/migrations/202612310004_admin_dashboard.sql) in the ECHO Supabase SQL Editor after the registration setup/repair. This enables the requested `admin` account using the password provided in the project request. The SQL contains only its bcrypt hash, and rerunning it preserves existing credentials.

Authentication happens in PostgreSQL through narrowly scoped RPC functions. Password hashes and session hashes live in the unexposed `echo_private` schema, with RLS and no browser-role table grants. Reading registration data requires a valid opaque session token, checked on every request. Tokens expire after eight hours, are revocable on logout, and stay in browser memory only; refreshing or closing the page requires signing in again. Five failed login attempts lock that administrator account for 15 minutes. No password, private key, or session token is embedded in the browser build or stored in localStorage/sessionStorage. Administrator sessions can view registrations and change their application roles. The dashboard has no edit-personal-details or delete actions.

The admin dashboard uses the same two public build variables as the form. Cloudflare Pages uses its default SPA fallback (keep the root build output free of `404.html`). Workers static assets use the checked-in `wrangler.jsonc` with `assets.not_found_handling = "single-page-application"`, so direct navigation to `/admin` and `/admin/create-password` serves the app. No `_redirects` rewrite file is required.

To rotate the bootstrap `admin` password after migration 006, use the Supabase SQL Editor to update its `echo_private.admin_credentials.password_hash` with `extensions.crypt` and `extensions.gen_salt('bf', 12)` and increment `password_version` in the same transaction. Delete its rows in `echo_private.admin_sessions` to clean up existing sessions. Keep the private schema unexposed; do not add public SELECT grants or policies for the dashboard.

## Registration roles

Apply [202612310005_user_roles.sql](supabase/migrations/202612310005_user_roles.sql) after registration setup and the admin dashboard migration, then rebuild/redeploy the website.

- Registration records have an application-level `role` of `member` or `admin`. Existing registrations and every new public submission default to `member`.
- The public submission function rejects role fields and explicitly sets `member`. It cannot promote an existing record through a retry; retries preserve roles assigned by the administrator.
- In `/admin`, open a record with **View**, select its role, click **Save role**, and confirm. The update is displayed only after the server confirms it.
- Each role change requires a valid, unexpired admin session. The database checks the administrator credential's current role on every read and change; demoting that credential invalidates its existing sessions for privileged operations. The bootstrap `admin` login remains an administrator.
- Direct browser table writes remain forbidden. Changes are recorded in the private `echo_private.role_changes` audit table. The public registration form has no role selector.
- Registration does not create Supabase Auth accounts or change Supabase's built-in `anon`/`authenticated` database roles. Admin-role records receive an email invitation to create an individual dashboard password through the existing private credential store, as described below.

## Registration welcome emails

Every new registrant receives a branded **Welcome to ECHO!** email after a confirmed save, regardless of their application role. This uses the existing Resend integration. The email includes the ECHO logo from `APP_BASE_URL/echo-logo.jpg`, the welcome message, and Instagram, Facebook, and website links. Keep `APP_BASE_URL` set to the publicly accessible website origin so email clients can load the logo. Administrator create-password invitations remain separate.

Apply [202701020009_welcome_greeting.sql](supabase/migrations/202701020009_welcome_greeting.sql) after migration 008 for personalized greetings: `Hi Nickname,` when a nickname is present, or `Hi FirstName LastName,` when it is null, empty, or whitespace. This updates the queue trigger and messages that have never been attempted; sent messages are preserved. The public form still requires a nickname.

The **Visit our Website** link in both email versions points to `https://fgaimecho.com/`.

## Duplicate registrations

Apply [202701020010_prevent_duplicate_registrations.sql](supabase/migrations/202701020010_prevent_duplicate_registrations.sql) after migration 009, deploy `register`, then rebuild/redeploy the website for the updated duplicate message. New registrations must use an email address that is not already registered. Email matching ignores capitalization and surrounding spaces. Matching names or phone numbers alone do not block different people from registering.

The database enforces this rule through a private table with a unique email key, including concurrent submissions, new request UUIDs, and direct Table Editor writes. Identical request-ID retries still acknowledge the original save. Duplicate attempts save no record and queue no welcome email; the form preserves the entered details and explains that the email is already registered.

Existing duplicate records are preserved and their request-ID retries still work. They block additional registrations for that email. Project owners can review these records separately; this migration does not merge or delete them. When an administrator changes or deletes a record, the email becomes available again only when no remaining record uses it. Browser roles cannot read or modify the private email claims.

## Welcome email deployment

1. Apply [202701020008_registration_welcome.sql](supabase/migrations/202701020008_registration_welcome.sql) after migration 007. This adds a private email queue and an insert trigger. Existing registrations are preserved and are not emailed retroactively.
2. Configure the same `RESEND_API_KEY`, verified `INVITE_FROM_EMAIL`, `APP_BASE_URL`, and optional `ALLOWED_ORIGINS` secrets used by administrator invitations. Optionally set `WELCOME_FROM_EMAIL` to a different verified sender; otherwise the invitation sender is used. Never put these secrets in `VITE_*` variables.
3. Deploy the new public registration Edge Function to the project configured by the website:

   ```sh
   npx supabase functions deploy register --project-ref YOUR_PROJECT_REF
   ```

4. Enable `pg_cron` and `pg_net` in **Database → Extensions**. In **Supabase Vault**, create `echo_project_url` containing the project URL and `echo_server_key` containing the project's default secret API key (or built-in service-role key on legacy projects). This must match the server key available to the Edge Function. Run [schedule_welcome_retries.sql](supabase/schedule_welcome_retries.sql) in the SQL Editor to retry pending messages every minute, up to five per invocation. The scheduler follows [Supabase's Vault and cron pattern](https://supabase.com/docs/guides/functions/schedule-functions). Restrict database login access because pg_net temporarily queues request headers in the database.
5. Rebuild and deploy the website. Deploy the migration and function before the website, so the new intake endpoint exists when the updated form is loaded.

The form calls `/functions/v1/register`, which validates the save through the existing database intake RPC before attempting email delivery. The queue is written in the registration transaction, so failed registrations produce no messages. Failed email delivery or missing email configuration does not undo a successful registration. Older clients and Table Editor inserts also enqueue messages for the scheduled worker. Without the scheduler, only submissions through the new Edge Function attempt immediate delivery; failures remain pending until an identical submission retry or a server-authorized worker call.

Identical submission retries create no extra queue records. A one-minute lease prevents concurrent sends, and a stable Resend idempotency key protects retries after uncertain responses. Accepted messages are marked with `sent_at`; this means provider acceptance, not confirmed inbox delivery. See **Resend → Emails** for delivery/bounce status. Automatic retries stop 23 hours after the first attempt, before [Resend's 24-hour idempotency window](https://resend.com/changelog/idempotency-keys) expires. Review any remaining rows against Resend's logs before taking further action; resetting an uncertain delivery can duplicate an email. Keep the sender and message content unchanged while jobs are retrying, since Resend requires identical payloads for an idempotency key.

Project operators can inspect outstanding messages in the SQL Editor (browser roles cannot access this queue):

```sql
select registration_id, created_at, first_attempt_at, attempts,
  first_attempt_at < now() - interval '23 hours' as needs_review
from echo_private.registration_welcome_emails
where sent_at is null
order by created_at;
```

Check Edge Function logs for deferred sends and the Cron job history for scheduler errors. After fixing missing secrets, pending messages with no prior attempt remain eligible. To stop scheduled retries, run `select cron.unschedule('echo-welcome-retries');` in the SQL Editor.

If submitting on localhost reports a connection error, check that `register` is deployed to the project in `.env.local`. A `404` / `Requested function was not found` response from `/functions/v1/register` means the function is missing; the failed browser preflight can hide that response as a network error. From the inner `attendent` directory, run `npx supabase functions deploy register --project-ref YOUR_PROJECT_REF`. Include your exact local origin in the function's `ALLOWED_ORIGINS` secret, for example `http://localhost:5173,http://127.0.0.1:5173`, and keep `APP_BASE_URL` set to the public website origin. Use the actual Vite port if it differs from 5173.

## Administrator create-password emails

Apply [202612310006_admin_member_passwords.sql](supabase/migrations/202612310006_admin_member_passwords.sql), then [202701010007_admin_invitations.sql](supabase/migrations/202701010007_admin_invitations.sql) in the ECHO Supabase SQL Editor. Existing credentials continue to work. Keep migrations in order; do not rerun an older migration over a newer one.

1. In [Resend](https://resend.com/domains), verify a sending domain using its supplied DNS records. Create a sending-only API key restricted to that domain.
2. In **Supabase → ECHO → Edge Functions → Secrets**, set `RESEND_API_KEY`, `INVITE_FROM_EMAIL` (for example `ECHO <no-reply@yourdomain.com>`), and `APP_BASE_URL` (your canonical website origin, for example `https://echo.yourdomain.com`, without a path). For localhost or preview deployments, optionally add `ALLOWED_ORIGINS` as a comma-separated list of exact origins, for example `http://localhost:5173,http://127.0.0.1:5173`. The invitation always links to `APP_BASE_URL`.
3. Deploy the Edge Function from this project directory:

   ```sh
   npx supabase login
   npx supabase functions deploy admin-invitations --project-ref YOUR_PROJECT_REF
   ```

   The checked-in `supabase/config.toml` disables the built-in JWT check for this function because ECHO uses custom administrator sessions. Every send still requires a valid administrator session verified by PostgreSQL. Supabase supplies the internal project URL and service credentials automatically; keep the `echo_private` schema unexposed.
4. Rebuild/redeploy the website to Cloudflare. Keep the existing two public `VITE_SUPABASE_*` variables. No email API key or service-role key belongs in the React environment.
5. Sign in at `/admin`, **View** a record, select **Admin**, then **Save role → Confirm role change**. The function promotes the record and submits its create-password invitation to Resend. The recipient opens the link, creates a password, and signs in at `/admin` with their registration email. Email matching is case-insensitive.

For existing admins, open their record and choose **Resend invitation**. Allow one minute between invitations per record. A new link replaces the old one. Links expire after 24 hours and can only be claimed once. Email previews/link scanners do not consume the invitation; the recipient must explicitly submit a password. Tokens are hashed in the private database, delivered in the URL fragment, removed from browser history on page load, and retained only in memory. Refreshing the password page requires reopening the email link.

Passwords require at least 12 characters and at most 72 UTF-8 bytes, and are hashed with bcrypt on the server. Creating/resetting a password revokes previous sessions; demotion revokes dashboard access and invitation links immediately. Manual password changes or registration email changes invalidate outstanding invitations. Members and admins without a password cannot sign in. Re-promotion permits an existing password to be used again and also sends a new invitation; old sessions stay revoked. The original bootstrap `admin` account remains available.

If switching from member to admin reports that the invitation function is not deployed, deploy `admin-invitations` to the same project referenced by `VITE_SUPABASE_URL`; running the SQL migration alone does not deploy an Edge Function. A 404 / `Requested function was not found` response confirms a missing function. Admin-to-member changes use the database directly and do not require email delivery. For localhost, add its exact origin (including the port) to `ALLOWED_ORIGINS` in the Edge Function secrets.

Missing email configuration prevents promotion through the service. If the role is saved but Resend rejects the email or times out, the dashboard displays the saved admin role and a delivery warning. Check **Resend → Emails** and **Supabase → Edge Functions → Logs**, correct the sender/API key, then resend after one minute. “Email sent” means Resend accepted the request, not confirmed inbox delivery; check spam and delivery/bounce status in Resend. There is no background retry worker. A network interruption can leave the result uncertain: refresh the dashboard before retrying. Use the dashboard/Edge Function for promotions; direct public role-promotion RPC calls are rejected to prevent bypassing the email flow. Changes made directly by a project owner in the Supabase Table Editor do not send invitations; use **Resend invitation** afterward.

See [Supabase email functions](https://supabase.com/docs/guides/functions/examples/send-emails) and [function secrets](https://supabase.com/docs/guides/functions/secrets). Local function secret templates are in `supabase/functions/.env.example`; copy to an ignored `.env` only when using the Supabase local stack. Never commit real secrets.

## Deploying to Cloudflare

Vite embeds the Supabase configuration into the browser bundle at build time. The local `.env.local` is excluded from Git, so a Cloudflare Git build needs its own variables. Adding runtime bindings alone or saving variables after a build does not change the already deployed JavaScript.

For **Cloudflare Pages with Git integration**:

1. Open the project under **Workers & Pages → Settings → Variables and Secrets**.
2. Select **Production** and add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, using the actual values from your working `.env.local`. Add them to Preview too if you use preview deployments.
3. Enter variable names and values in their separate inputs. The value contains only the URL or publishable key; do not paste the `NAME=` prefix into the value input.
4. Use `npm run build` with output directory `dist`. If the Git repository contains the app inside `attendent/`, set the build root to `attendent`.
5. Trigger a new build/deployment after saving the variables. Reload the newly deployed site when the build completes.

For **Cloudflare Workers Builds** (the `echo-attendant` Worker):

1. Under **Settings → Build**, set the root directory to the folder containing `package.json` and `wrangler.jsonc`. Use `attendent` if the repository contains that subfolder, or leave the root blank if those files are at the repository root.
2. Set the **Build command** to `npm run build` and the **Deploy command** to `npx wrangler deploy`.
3. Put `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` under **Build variables and secrets**, then trigger a new build. This static Vite app reads build-time variables; Worker runtime bindings are separate.
4. Commit the checked-in `wrangler.jsonc` with the app. It names the Worker `echo-attendant`, deploys `dist` as static assets, and enables single-page application navigation for `/admin` and `/admin/create-password`. No Worker JavaScript entry point is needed for this static app.
5. After deploying, copy the actual production `workers.dev` address from Cloudflare into the Supabase Edge Function secret `APP_BASE_URL`, then resend invitations. Existing emails keep their original URL.

To check the Worker packaging locally without uploading anything, run `npm run build` followed by `npx wrangler deploy --dry-run`. A failed Cloudflare build can occur during dependency installation, the app build, or the Wrangler deploy step; inspect the first error in its build log before changing dependencies. If deployment reports `Invalid _redirects configuration` / `Infinite loop detected`, remove the old `public/_redirects` rewrite file and deploy the latest code with the SPA configuration above. Use a current Node.js LTS release for Wrangler; older non-LTS Node versions can fail before the CLI starts.

For **Direct Upload**, build locally with the working `.env.local`, then upload the resulting `dist` directory as a new deployment. Upload the compiled assets; `.env.local` is not a browser asset.

Use the public `sb_publishable_` key only. A secret/service-role key never belongs in a `VITE_*` variable.

References: [Vite environment variables](https://vite.dev/guide/env-and-mode), [Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/), [Workers build variables](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/).

## How a registration is saved

The form calls `POST <SUPABASE_URL>/functions/v1/register` using the public publishable key. The Edge Function calls `submit_registration` with server credentials, then attempts the queued welcome email. The narrowly scoped PostgreSQL function validates the incoming fields, then inserts a record into `public.registrations`. The function uses a fixed empty search path and fully qualified table references.

- Nickname is required, appears before Date of Birth, supports browser autofill, and is stored as `nickname`. Blank or whitespace-only nicknames are rejected. Older records without a nickname are preserved; the database constraint applies to new inserts and updates.
- All personal fields have database constraints, including actual dates, no future DOB, phone format, email, field lengths, country format, and postal codes.
- Dates entered as `MM/DD/YYYY` are stored as PostgreSQL `date` values. Creation times are set by the database.
- Each submission has a UUID. An identical retry acknowledges the existing save; a conflicting retry cannot overwrite it. The UUID is held in memory for the current form session only.
- Row Level Security is enabled. The `anon` and `authenticated` browser roles have **no SELECT, INSERT, UPDATE, or DELETE access** to the table. Their only database registration permission is executing the write-only intake function; email queue operations require server credentials. No personal information is returned from it.
- Success appears only after Supabase acknowledges the matching submission UUID. Network failures, database errors, and malformed acknowledgments preserve the form and show an error.
- Authorized project administrators can view records in the Supabase Table Editor under **public → registrations**. Do not add permissive read policies to make a browser dashboard work.

The intake function intentionally permits unauthenticated registration, because this is a public registration form. The publishable key is public, and RLS does not prevent submission spam. Before public production use, add rate limiting/bot protection appropriate to your traffic, an accurate privacy notice and retention policy, and restricted staff access to the Supabase organization. Protect administrative credentials and backups. Browser reloads or separate tabs generate new request UUIDs, but migration 010 prevents a second registration for an existing email address.

## Checks

```sh
npm test
npm run lint
npm run build
npx playwright install chromium
npm run test:e2e
```

If Chrome is already installed, use `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e` instead of downloading Chromium.

The database tests apply the actual migration to an isolated PostgreSQL engine (PGlite), exercise the anonymous role, verify RLS/table grants, validate real saves, and check duplicate retries and bad input. Submission tests verify the public key, payload, fail-closed configuration, errors, and acknowledgment. Browser tests run on isolated port 5175 using a fictional Supabase URL and mocked RPC responses; they never write test data to your real project. These checks do not replace a final connection test against the created ECHO project.

`npm run preview` serves the production build. It uses the Supabase configuration embedded at build time, so submission works without a Vite proxy or local API when the project is configured.

## Structure

```text
src/components/ui/       reusable UI components
src/components/          form fields and DOB picker
src/lib/registration.ts  validation and input formatting
src/lib/submission.ts    registration Edge Function submission and acknowledgment
src/App.tsx              registration page
src/index.css            monochrome responsive theme
supabase/migrations/     database schema, restrictions, intake, and email queue
supabase/functions/      registration welcome and administrator invitation services
.env.example             public configuration template
tests/                   validation, submission, database, and browser tests
```

Old local JSON files are unused and have not been imported automatically. Existing records should be reviewed and migrated explicitly if needed. No personal information is stored in browser localStorage or sessionStorage.
