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

## How a registration is saved

The form calls `POST <SUPABASE_URL>/rest/v1/rpc/submit_registration` using the public publishable key. The narrowly scoped PostgreSQL function validates the incoming fields, then inserts a record into `public.registrations`. The function uses a fixed empty search path and fully qualified table references.

- Nickname is required, appears before Date of Birth, supports browser autofill, and is stored as `nickname`. Blank or whitespace-only nicknames are rejected. Older records without a nickname are preserved; the database constraint applies to new inserts and updates.
- All personal fields have database constraints, including actual dates, no future DOB, phone format, email, field lengths, country format, and postal codes.
- Dates entered as `MM/DD/YYYY` are stored as PostgreSQL `date` values. Creation times are set by the database.
- Each submission has a UUID. An identical retry acknowledges the existing save; a conflicting retry cannot overwrite it. The UUID is held in memory for the current form session only.
- Row Level Security is enabled. The `anon` and `authenticated` browser roles have **no SELECT, INSERT, UPDATE, or DELETE access** to the table. Their only registration permission is executing the write-only intake function. No personal information is returned from it.
- Success appears only after Supabase acknowledges the matching submission UUID. Network failures, database errors, and malformed acknowledgments preserve the form and show an error.
- Authorized project administrators can view records in the Supabase Table Editor under **public → registrations**. Do not add permissive read policies to make a browser dashboard work.

The intake function intentionally permits unauthenticated registration, because this is a public registration form. The publishable key is public, and RLS does not prevent submission spam. Before public production use, add rate limiting/bot protection appropriate to your traffic, an accurate privacy notice and retention policy, and restricted staff access to the Supabase organization. Protect administrative credentials and backups. Browser reloads or separate tabs generate new request UUIDs, so they are distinct registrations; the system does not deduplicate people by email.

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
src/lib/submission.ts    Supabase RPC submission and acknowledgment
src/App.tsx              registration page
src/index.css            monochrome responsive theme
supabase/migrations/     database schema, restrictions, and intake function
.env.example             public configuration template
tests/                   validation, submission, database, and browser tests
```

Old local JSON files are unused and have not been imported automatically. Existing records should be reviewed and migrated explicitly if needed. No personal information is stored in browser localStorage or sessionStorage.
