import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
const db = new PGlite({ extensions: { pgcrypto } })
await db.exec('create role anon; create role authenticated; create role service_role bypassrls;')
const directory = new URL('../supabase/migrations/', import.meta.url)
for (const name of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(name, directory), 'utf8'))
const valid = { firstName: 'Alex', middleName: '', lastName: 'Morgan', nickname: 'Lex', dateOfBirth: '04/12/1995', phone: '(312) 555-0199', email: 'fictional@example.com', street: '123 Test Street', apartment: '', city: 'Chicago', state: 'IL', zip: '60601', country: 'US' }
const asRole = async (role, operation) => { await db.exec(`set role ${role}`); try { return await operation() } finally { await db.exec('reset role') } }
const submit = (id, data = { ...valid, email: `${id}@example.com` }) => asRole('anon', () => db.query('select public.submit_registration($1::jsonb,$2::uuid)', [JSON.stringify(data), id]))
const claim = id => asRole('service_role', async () => (await db.query('select public.echo_claim_registration_welcome($1::uuid) as job', [id])).rows[0].job)
const finish = (id, attempt) => asRole('service_role', () => db.query('select public.echo_finish_registration_welcome($1::uuid,$2)', [id, attempt]))
after(() => db.close())
test('greetings prefer a trimmed nickname and fall back to first and last name for null or blank nicknames', async () => {
  for (const [nickname, expected] of [['Lex', 'Lex'], [' Lex ', 'Lex'], [null, 'Alex Morgan'], ['', 'Alex Morgan'], ['   ', 'Alex Morgan'], ['\t\n', 'Alex Morgan']]) {
    const { rows } = await db.query('select echo_private.registration_greeting_name($1,$2,$3) as name', [nickname, 'Alex', 'Morgan'])
    assert.equal(rows[0].name, expected)
  }
})
test('a committed save queues one message, identical retries queue none, invalid saves queue none', async () => {
  const id = crypto.randomUUID()
  await submit(id, valid); await submit(id, valid)
  assert.deepEqual((await db.query('select email, name, attempts from echo_private.registration_welcome_emails where registration_id=$1', [id])).rows, [{ email: valid.email, name: 'Lex', attempts: 0 }])
  const invalid = crypto.randomUUID()
  await assert.rejects(submit(invalid, { ...valid, email: 'invalid' }))
  assert.equal((await db.query('select * from echo_private.registration_welcome_emails where registration_id=$1', [invalid])).rows.length, 0)
})
test('browser roles cannot read, claim, or mark queued messages', async () => {
  for (const role of ['anon', 'authenticated']) await asRole(role, async () => {
    for (const sql of ['select * from echo_private.registration_welcome_emails', 'select public.echo_claim_registration_welcome(null)', "select public.echo_finish_registration_welcome(gen_random_uuid(),1)"]) await assert.rejects(db.query(sql), /permission denied/)
  })
})
test('leases and sent records prevent duplicates; stale workers cannot finish a newer attempt', async () => {
  const id = crypto.randomUUID()
  await submit(id)
  assert.equal((await claim(id)).attempt, 1)
  assert.equal(await claim(id), null)
  await db.query("update echo_private.registration_welcome_emails set lease_until=clock_timestamp()-interval '1 second' where registration_id=$1", [id])
  assert.equal((await claim(id)).attempt, 2)
  await finish(id, 1)
  assert.equal((await db.query('select sent_at from echo_private.registration_welcome_emails where registration_id=$1', [id])).rows[0].sent_at, null)
  await finish(id, 2)
  assert.equal(await claim(id), null)
})
test('uncertain deliveries older than the safe provider retry window require manual review', async () => {
  const id = crypto.randomUUID()
  await submit(id); await claim(id)
  await db.query("update echo_private.registration_welcome_emails set lease_until=clock_timestamp()-interval '1 second', first_attempt_at=clock_timestamp()-interval '24 hours' where registration_id=$1", [id])
  assert.equal(await claim(id), null)
})
