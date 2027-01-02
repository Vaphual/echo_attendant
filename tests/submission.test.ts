import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getSupabaseConfig, submitRegistration, SubmissionError } from '../src/lib/submission.ts'
import { defaultValues } from '../src/lib/registration.ts'
const environment = { VITE_SUPABASE_URL: 'https://echo-test.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_public_key' }
const id = '12f74b87-538c-435f-b22a-289c9349034f'
const valid = { ...defaultValues, firstName: 'Alex', lastName: 'Morgan', nickname: 'Lex', dateOfBirth: '04/12/1995', phone: '(312) 555-0199', email: 'alex@example.com', street: '123 Test Street', city: 'Chicago', state: 'IL', zip: '60601' }
const kind = (name: SubmissionError['kind']) => (error: unknown) => error instanceof SubmissionError && error.kind === name

test('requires a secure project URL and public publishable key', () => {
  assert.equal(getSupabaseConfig({}), null)
  assert.equal(getSupabaseConfig({ ...environment, VITE_SUPABASE_URL: 'http://example.com' }), null)
  assert.equal(getSupabaseConfig({ ...environment, VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_do_not_expose' }), null)
  assert.equal(getSupabaseConfig({ ...environment, VITE_SUPABASE_URL: 'https://user:password@example.com' }), null)
  assert.equal(getSupabaseConfig({ ...environment, VITE_SUPABASE_URL: 'https://example.com/?key=secret' }), null)
  assert.equal(getSupabaseConfig({ VITE_SUPABASE_URL: 'https://YOUR_PROJECT_REF.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_YOUR_PUBLIC_KEY' }), null)
  assert.equal(getSupabaseConfig(environment)?.url, environment.VITE_SUPABASE_URL)
})
test('missing configuration never falls back to a local database', async () => {
  let called = false
  await assert.rejects(submitRegistration(valid, id, { environment: {}, fetcher: async () => { called = true; return new Response('{}') } }), kind('configuration'))
  assert.equal(called, false)
})
test('sends validated data only to the registration Edge Function and requires acknowledgment', async () => {
  const result = await submitRegistration(valid, id, { environment, fetcher: async (url, init) => {
    assert.equal(url, 'https://echo-test.supabase.co/functions/v1/register')
    assert.equal(init?.method, 'POST')
    assert.equal(new Headers(init?.headers).get('apikey'), environment.VITE_SUPABASE_PUBLISHABLE_KEY)
    assert.equal(new Headers(init?.headers).has('authorization'), false)
    assert.deepEqual(JSON.parse(String(init?.body)), { p_registration: valid, p_request_id: id })
    return Response.json({ id })
  } })
  assert.deepEqual(result, { id })
})
test('refuses invalid input before making a network request', async () => {
  let called = false
  const fetcher = async () => { called = true; return Response.json({ id }) }
  await assert.rejects(submitRegistration({ ...valid, email: 'invalid' }, id, { environment, fetcher }), kind('validation'))
  await assert.rejects(submitRegistration(valid, 'invalid-id', { environment, fetcher }), kind('validation'))
  assert.equal(called, false)
})
test('rejects failed saves, conflicting retries, network errors, and unconfirmed responses', async () => {
  for (const status of [400, 401, 403, 500, 503]) await assert.rejects(submitRegistration(valid, id, { environment, fetcher: async () => new Response('{}', { status }) }), kind('server'))
  await assert.rejects(submitRegistration(valid, id, { environment, fetcher: async () => new Response('{}', { status: 409 }) }), kind('conflict'))
  await assert.rejects(submitRegistration(valid, id, { environment, fetcher: async () => { throw new TypeError('Network error') } }), kind('network'))
  for (const response of [new Response(null, { status: 204 }), Response.json({ id: 'wrong-id' }), Response.json({}), new Response('not-json')]) await assert.rejects(submitRegistration(valid, id, { environment, fetcher: async () => response }), kind('server'))
})

test('missing or blank nicknames are rejected before a network request', async () => {
  let called = false
  const fetcher = async () => { called = true; return Response.json({ id }) }
  for (const nickname of ['', '   ', '\t']) {
    await assert.rejects(submitRegistration({ ...valid, nickname }, id, { environment, fetcher }), kind('validation'))
  }
  assert.equal(called, false)
})
test('duplicate email conflicts explain that the person is already registered', async () => {
  await assert.rejects(submitRegistration(valid, id, { environment, fetcher: async () => Response.json({ code: 'REGISTRATION_EXISTS' }, { status: 409 }) }), error => {
    assert.ok(error instanceof SubmissionError)
    assert.equal(error.kind, 'conflict')
    assert.match(error.message, /email address is already registered/)
    assert.ok(!error.message.includes('Refresh'))
    return true
  })
})

test('a missing registration function is a setup error, including when its preflight hides the 404', async () => {
  const calls: RequestInit[] = []
  await assert.rejects(submitRegistration(valid, id, { environment, fetcher: async (_url, init) => {
    calls.push(init!)
    if (init?.method === 'POST') throw new TypeError('Failed to fetch')
    return Response.json({ code: 'NOT_FOUND' }, { status: 404 })
  } }), kind('configuration'))
  assert.deepEqual(calls.map(call => call.method), ['POST', 'GET'])
  assert.equal(calls[1].body, undefined)
  assert.equal(calls[1].credentials, 'omit')
  await assert.rejects(submitRegistration(valid, id, { environment, fetcher: async () => Response.json({ code: 'NOT_FOUND' }, { status: 404 }) }), kind('configuration'))
})

test('identifies missing database setup without exposing database details', async () => {
  for (const error of [
    { code: '22023', message: 'Invalid registration fields.' },
    { code: 'PGRST202', message: 'Function not found' },
    { code: 'PGRST204', message: 'Column not found' },
    { code: '42703', message: 'Internal database detail that must not reach the user' },
  ]) {
    await assert.rejects(submitRegistration(valid, id, { environment, fetcher: async () => Response.json(error, { status: 400 }) }), failure => {
      assert.equal(failure instanceof SubmissionError, true)
      assert.equal(failure.kind, 'configuration')
      assert.equal(failure.message.includes(error.message), false)
      return true
    })
  }
})

test('the public registration client never submits a user-supplied role', async () => {
  await submitRegistration({ ...valid, role: 'admin' } as typeof valid, id, { environment, fetcher: async (_url, init) => {
    const body = JSON.parse(String(init?.body))
    assert.equal(Object.hasOwn(body.p_registration, 'role'), false)
    return Response.json({ id })
  } })
})
