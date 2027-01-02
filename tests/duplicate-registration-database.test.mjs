import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
const db = new PGlite({ extensions: { pgcrypto } })
await db.exec('create role anon; create role authenticated; create role service_role bypassrls;')
const valid = { firstName: 'Alex', middleName: '', lastName: 'Morgan', nickname: 'Lex', dateOfBirth: '04/12/1995', phone: '(312) 555-0199', email: 'legacy@example.com', street: '123 Test Street', apartment: '', city: 'Chicago', state: 'IL', zip: '60601', country: 'US' }
const legacyIds = [crypto.randomUUID(), crypto.randomUUID()]
const asAnon = async operation => { await db.exec('set role anon'); try { return await operation() } finally { await db.exec('reset role') } }
const submit = (data, id = crypto.randomUUID()) => asAnon(() => db.query('select public.submit_registration($1::jsonb,$2::uuid) as result', [JSON.stringify(data), id]))
const directory = new URL('../supabase/migrations/', import.meta.url)
for (const name of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
  if (name === '202701020010_prevent_duplicate_registrations.sql') {
    for (const id of legacyIds) await submit(valid, id)
  }
  await db.exec(await readFile(new URL(name, directory), 'utf8'))
}
after(() => db.close())

test('legacy duplicates are preserved and retryable, while another registration for that email is blocked', async () => {
  assert.equal((await db.query('select count(*)::integer as total from public.registrations where email=$1', [valid.email])).rows[0].total, 2)
  for (const id of legacyIds) assert.equal((await submit(valid, id)).rows[0].result.id, id)
  await assert.rejects(submit(valid), /Registration email is already registered/)
})
test('new UUIDs, email casing, whitespace, and changed personal fields cannot bypass duplicate protection', async () => {
  const id = crypto.randomUUID()
  const data = { ...valid, email: 'Unique@example.com' }
  await submit(data, id)
  assert.equal((await submit(data, id)).rows[0].result.id, id)
  for (const email of ['Unique@example.com', 'UNIQUE@EXAMPLE.COM', ' unique@example.com ']) {
    const duplicateId = crypto.randomUUID()
    await assert.rejects(submit({ ...data, email, firstName: 'Another' }, duplicateId), /Registration email is already registered/)
    assert.equal((await db.query('select * from public.registrations where id=$1', [duplicateId])).rows.length, 0)
    assert.equal((await db.query('select * from echo_private.registration_welcome_emails where registration_id=$1', [duplicateId])).rows.length, 0)
  }
  await assert.rejects(submit({ ...data, firstName: 'Changed' }, id), /already been used/)
})
test('distinct people can share a name or phone when their email addresses differ', async () => {
  for (const email of ['person-one@example.com', 'person-two@example.com']) await submit({ ...valid, email })
})
test('email changes enforce uniqueness and release the old email after the last matching record is gone', async () => {
  const id = crypto.randomUUID(), otherId = crypto.randomUUID()
  await submit({ ...valid, email: 'old@example.com' }, id)
  await submit({ ...valid, email: 'taken@example.com' }, otherId)
  await assert.rejects(db.query('update public.registrations set email=$1 where id=$2', ['TAKEN@example.com', id]), /Registration email is already registered/)
  await db.query('update public.registrations set email=$1 where id=$2', ['new@example.com', id])
  await submit({ ...valid, email: 'old@example.com' })
  await db.query('delete from public.registrations where id=$1', [id])
  await submit({ ...valid, email: 'new@example.com' })
  await db.query('delete from public.registrations where id=$1', [legacyIds[0]])
  await assert.rejects(submit(valid), /Registration email is already registered/)
  await db.query('delete from public.registrations where id=$1', [legacyIds[1]])
  await submit(valid)
})
test('browser roles cannot access or modify private email claims', async () => {
  await asAnon(async () => {
    for (const sql of ['select * from echo_private.registration_email_claims', 'delete from echo_private.registration_email_claims']) await assert.rejects(db.query(sql), /permission denied/)
  })
})
