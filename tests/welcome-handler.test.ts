import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registrationHandler } from '../supabase/functions/register/handler'
const id = '13545404-c802-46b9-a540-246f7094bcb4'
const settings: Record<string, string> = { APP_BASE_URL: 'https://echo.example.com', RESEND_API_KEY: 'test-resend', INVITE_FROM_EMAIL: 'ECHO <hello@example.com>', SUPABASE_URL: 'https://test.supabase.co', SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_test' }) }
const registration = { firstName: 'Alex', nickname: '<Lex>', email: 'client-input@example.com' }
const makeRequest = (body: unknown = { p_registration: registration, p_request_id: id }, key = 'sb_publishable_test') => new Request('https://test.supabase.co/functions/v1/register', { method: 'POST', headers: { Origin: settings.APP_BASE_URL, apikey: key }, body: JSON.stringify(body) })
function setup(mode = '', overrides: Record<string, string> = {}) {
  const calls: { url: string; body: Record<string, unknown>; headers: Headers }[] = []
  const handler = registrationHandler({ env: { get: name => ({ ...settings, ...overrides })[name] }, fetch: (async (url, options) => {
    const address = String(url)
    calls.push({ url: address, body: JSON.parse(String(options?.body)), headers: new Headers(options?.headers) })
    if (address.endsWith('/submit_registration')) {
      if (mode === 'duplicate') return Response.json({ code: '23505', message: 'Registration email is already registered.' }, { status: 409 })
      if (mode === 'save-failure') return Response.json({ code: '23505', message: 'private database details' }, { status: 409 })
      if (mode === 'unconfirmed') return Response.json({ id: 'wrong' })
      return Response.json({ id })
    }
    if (address.endsWith('/echo_claim_registration_welcome')) return mode === 'already-sent' ? Response.json(null) : Response.json({ id, name: '<Lex>', email: 'stored@example.com', attempt: 1 })
    if (address === 'https://api.resend.com/emails') {
      if (mode === 'timeout') throw new TypeError('network failed')
      return Response.json({ id: 'provider-id' }, { status: mode === 'provider-failure' ? 500 : 200 })
    }
    if (mode === 'finish-failure') throw new TypeError('network failed')
    return new Response(null, { status: 204 })
  }) as typeof fetch })
  return { handler, calls }
}
test('confirmed registration sends the ECHO welcome and logo to the stored recipient, then records acceptance', async () => {
  const { handler, calls } = setup()
  const response = await handler(makeRequest())
  assert.deepEqual(await response.json(), { id })
  assert.equal(calls.length, 4)
  assert.ok(calls[0].url.endsWith('/submit_registration'))
  assert.equal(calls[0].headers.get('apikey'), 'sb_secret_test')
  assert.equal(calls[0].headers.has('authorization'), false)
  assert.deepEqual(calls[2].body.to, ['stored@example.com'])
  assert.match(String(calls[2].body.text), /Hi <Lex>,/)
  assert.match(String(calls[2].body.html), /<p>Hi &lt;Lex&gt;,<\/p>/)
  assert.ok(!String(calls[2].body.html).includes('Hi <Lex>'))
  assert.match(String(calls[2].body.html), /src="https:\/\/echo.example.com\/echo-logo.jpg" alt="ECHO"/)
  for (const content of [calls[2].body.html, calls[2].body.text]) {
    assert.match(String(content), /WELCOME TO ECHO!/)
    assert.match(String(content), /You belong here\. 🤍/)
    assert.match(String(content), /Full Gospel Assembly International Ministry/)
    assert.match(String(content), /pre-service and post-service Coffee Chats/)
    assert.match(String(content), /EVERY FRIDAY NIGHT/)
    assert.match(String(content), /6:30 PM/)
    assert.match(String(content), /7:00–9:00 PM/)
    assert.match(String(content), /9:00–9:30 PM/)
    assert.match(String(content), /Coffee &(?:amp;)? fellowship/)
    assert.match(String(content), /Worship &(?:amp;)? Word/)
    assert.match(String(content), /After-service fellowship/)
    assert.match(String(content), /For high school graduates ages 18 and older\./)
    assert.match(String(content), /https:\/\/www.instagram.com\/fgaimecho\//)
    assert.match(String(content), /https:\/\/www.facebook.com\/fgaimecho/)
    assert.match(String(content), /https:\/\/fgaimecho.com\//)
    assert.match(String(content), /Echo Heaven, Echo the Gospel!/)
  }
  assert.match(String(calls[2].body.html), /<strong><em>For high school graduates ages 18 and older\.<\/em><\/strong>/)
  assert.equal(calls[2].headers.get('Idempotency-Key'), `echo-welcome-${id}`)
  assert.deepEqual(calls[3].body, { p_registration_id: id, p_attempt: 1 })
})
test('failed and unconfirmed saves never claim a welcome email', async () => {
  for (const mode of ['save-failure', 'unconfirmed']) {
    const { handler, calls } = setup(mode)
    const response = await handler(makeRequest())
    assert.equal(response.ok, false)
    assert.equal(calls.length, 1)
    assert.ok(!(await response.text()).includes('private database details'))
  }
})
test('duplicate registrations return an already-registered conflict and never send email', async () => {
  const { handler, calls } = setup('duplicate')
  const response = await handler(makeRequest())
  assert.equal(response.status, 409)
  assert.deepEqual(await response.json(), { code: 'REGISTRATION_EXISTS', message: 'This email address is already registered.' })
  assert.equal(calls.length, 1)
})
test('provider failure, timeout, missing configuration and failed acceptance recording preserve a successful registration', async () => {
  for (const mode of ['provider-failure', 'timeout', 'missing-config', 'finish-failure']) {
    const { handler, calls } = setup(mode, mode === 'missing-config' ? { RESEND_API_KEY: '' } : {})
    const response = await handler(makeRequest())
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { id })
    if (mode !== 'finish-failure') assert.ok(!calls.some(call => call.url.endsWith('/echo_finish_registration_welcome')))
  }
})
test('already-sent or leased messages do not send another welcome', async () => {
  const { handler, calls } = setup('already-sent')
  assert.deepEqual(await (await handler(makeRequest())).json(), { id })
  assert.equal(calls.length, 2)
})
test('queue draining requires server credentials and never submits a registration', async () => {
  const { handler, calls } = setup('already-sent')
  assert.equal((await handler(makeRequest({ retryPending: true }))).status, 401)
  assert.equal(calls.length, 0)
  assert.deepEqual(await (await handler(makeRequest({ retryPending: true }, 'sb_secret_test'))).json(), { accepted: 0 })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].body, { p_registration_id: null })
})
test('origin, payload, preflight and method checks run before any save or send', async () => {
  const { handler, calls } = setup()
  assert.equal((await handler(new Request(makeRequest(), { headers: { Origin: 'https://attacker.example' } }))).status, 403)
  assert.equal((await handler(makeRequest({ p_request_id: 'bad' }))).status, 400)
  assert.equal((await handler(new Request('https://test.supabase.co', { method: 'OPTIONS', headers: { Origin: settings.APP_BASE_URL } }))).status, 204)
  assert.equal((await handler(new Request('https://test.supabase.co'))).status, 405)
  assert.equal(calls.length, 0)
})
test('an optional welcome sender overrides the invitation sender', async () => {
  const { handler, calls } = setup('', { WELCOME_FROM_EMAIL: 'Welcome <welcome@example.com>' })
  await handler(makeRequest())
  assert.equal(calls[2].body.from, 'Welcome <welcome@example.com>')
})
