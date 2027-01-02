type Dependencies = { env: { get: (name: string) => string | undefined }; fetch: typeof fetch }
type Job = { id: string; email: string; name: string; attempt: number }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)

export function registrationHandler({ env, fetch: request }: Dependencies) {
  return async (req: Request): Promise<Response> => {
    let base: URL
    try {
      base = new URL(env.get('APP_BASE_URL') || '')
      if ((base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname))) || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw new Error('Invalid URL')
    } catch { return Response.json({ error: 'Registration service is not configured.' }, { status: 503 }) }
    const origin = req.headers.get('Origin')
    const allowed = new Set([base.origin, ...(env.get('ALLOWED_ORIGINS') || '').split(',').map(value => value.trim()).filter(Boolean)])
    if (origin && !allowed.has(origin)) return Response.json({ error: 'Origin is not allowed.' }, { status: 403 })
    const headers = { 'Access-Control-Allow-Origin': origin || base.origin, 'Access-Control-Allow-Headers': 'apikey, content-type, authorization, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store', Vary: 'Origin' }
    const json = (body: unknown, status = 200) => Response.json(body, { status, headers })
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
    const supabaseUrl = env.get('SUPABASE_URL')?.replace(/\/+$/, '')
    let serverKey = env.get('SUPABASE_SERVICE_ROLE_KEY')
    try { serverKey = JSON.parse(env.get('SUPABASE_SECRET_KEYS') || '{}').default || serverKey } catch { /* Legacy service-role key fallback. */ }
    if (!supabaseUrl || !serverKey) return json({ error: 'Registration service is not configured.' }, 503)
    let input: { p_registration?: unknown; p_request_id?: unknown; retryPending?: unknown }
    try {
      if (Number(req.headers.get('Content-Length') || 0) > 20000) return json({ error: 'Invalid request.' }, 400)
      const text = await req.text()
      if (text.length > 20000) return json({ error: 'Invalid request.' }, 400)
      input = JSON.parse(text)
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid request')
    } catch { return json({ error: 'Invalid request.' }, 400) }
    const retry = input.retryPending === true
    // Draining the private queue is restricted to server-side schedulers/operators.
    if (retry && req.headers.get('apikey') !== serverKey) return json({ error: 'Unauthorized.' }, 401)
    if (!retry && (typeof input.p_request_id !== 'string' || !uuid.test(input.p_request_id) || !input.p_registration || typeof input.p_registration !== 'object' || Array.isArray(input.p_registration))) return json({ error: 'Invalid request.' }, 400)
    const rpc = (name: string, body: unknown) => {
      const rpcHeaders: Record<string, string> = { apikey: serverKey!, 'Content-Type': 'application/json' }
      if (!serverKey!.startsWith('sb_secret_')) rpcHeaders.Authorization = `Bearer ${serverKey}`
      return request(`${supabaseUrl}/rest/v1/rpc/${name}`, { method: 'POST', headers: rpcHeaders, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
    }
    if (!retry) {
      try {
        const response = await rpc('submit_registration', { p_registration: input.p_registration, p_request_id: input.p_request_id })
        const result = await response.json()
        if (!response.ok) {
          const code = typeof result?.code === 'string' ? result.code : ''
          if (code === '23505' && result.message === 'Registration email is already registered.') {
            return json({ code: 'REGISTRATION_EXISTS', message: 'This email address is already registered.' }, 409)
          }
          // Preserve known setup errors without exposing database diagnostics.
          return json({ code, message: code === '22023' && result.message === 'Invalid registration fields.' ? result.message : 'Registration could not be saved.' }, code === '23505' ? 409 : response.status)
        }
        if (result?.id !== input.p_request_id) throw new Error('Unconfirmed save')
      } catch { return json({ error: 'Registration could not be confirmed. Retry with the same request ID.' }, 503) }
    }

    const resendKey = env.get('RESEND_API_KEY')?.trim()
    const sender = (env.get('WELCOME_FROM_EMAIL') || env.get('INVITE_FROM_EMAIL'))?.trim()
    const senderAddress = sender?.includes('<') ? sender.match(/^[^<>\r\n]+<([^<>\s]+)>$/)?.[1] : sender
    const emailConfigured = resendKey && sender && !/[\r\n]/.test(sender) && senderAddress && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(senderAddress)
    let accepted = 0
    if (emailConfigured) {
      try {
        for (let index = 0; index < (retry ? 5 : 1); index++) {
          const claimed = await rpc('echo_claim_registration_welcome', { p_registration_id: retry ? null : input.p_request_id })
          if (!claimed.ok) throw new Error('Welcome queue unavailable')
          const job: Job | null = await claimed.json()
          if (!job) break
          const text = `WELCOME TO ECHO!

Hi ${job.name},

You belong here. 🤍

We're so glad you're here! ECHO is a service of Full Gospel Assembly International Ministry, where we come together to encounter Jesus, grow in faith, and build meaningful connections.

Join us for our pre-service and post-service Coffee Chats, where you can meet amazing people, share stories and testimonies, encourage one another, and discover more opportunities to connect, serve, and grow together in Christ.

No matter where you are in your faith journey, there's a place for you here.

EVERY FRIDAY NIGHT

6:30 PM — Coffee & fellowship
7:00–9:00 PM — Worship & Word
9:00–9:30 PM — After-service fellowship

For high school graduates ages 18 and older.

Let's Stay Connected!

Follow us for upcoming services, events, inspiring messages, and everything happening at ECHO.

- Follow us on Instagram: https://www.instagram.com/fgaimecho/
- Follow us on Facebook: https://www.facebook.com/fgaimecho
- Visit our Website: https://fgaimecho.com/

We can't wait to get to know you and walk this journey of faith together!

Echo Heaven, Echo the Gospel!`
          const logoUrl = escapeHtml(new URL('/echo-logo.jpg', base).href)
          const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Welcome to ECHO!</title></head>
<body style="margin:0;padding:0;background-color:#f5f5f5;color:#18181b;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f5f5f5;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background-color:#ffffff;">
        <tr><td align="center" style="padding:32px 24px 24px;border-bottom:1px solid #e4e4e7;">
          <img src="${logoUrl}" alt="ECHO" width="112" height="112" style="display:block;width:112px;height:112px;border:0;">
        </td></tr>
        <tr><td style="padding:32px 24px;font-size:16px;line-height:1.7;">
          <h1 style="margin:0 0 12px;font-size:30px;line-height:1.2;">WELCOME TO ECHO!</h1>
          <p>Hi ${escapeHtml(job.name)},</p>
          <p style="margin:0 0 28px;font-size:20px;"><strong>You belong here. 🤍</strong></p>
          <p>We're so glad you're here! ECHO is a service of Full Gospel Assembly International Ministry, where we come together to encounter Jesus, grow in faith, and build meaningful connections.</p>
          <p>Join us for our pre-service and post-service Coffee Chats, where you can meet amazing people, share stories and testimonies, encourage one another, and discover more opportunities to connect, serve, and grow together in Christ.</p>
          <p>No matter where you are in your faith journey, there's a place for you here.</p>
          <h2 style="margin:28px 0 16px;color:#b72b4e;font-size:18px;letter-spacing:3px;">EVERY FRIDAY NIGHT</h2>
          <table aria-label="Friday service hours" width="100%" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:16px;line-height:1.5;">
            <tbody>
              <tr>
                <th scope="row" align="left" valign="top" style="padding:14px 16px 14px 0;border-top:1px solid #d4d4d8;font-weight:bold;">6:30 PM</th>
                <td valign="top" style="padding:14px 0;border-top:1px solid #d4d4d8;">Coffee &amp; fellowship</td>
              </tr>
              <tr>
                <th scope="row" align="left" valign="top" style="padding:14px 16px 14px 0;border-top:1px solid #d4d4d8;font-weight:bold;">7:00–9:00 PM</th>
                <td valign="top" style="padding:14px 0;border-top:1px solid #d4d4d8;">Worship &amp; Word</td>
              </tr>
              <tr>
                <th scope="row" align="left" valign="top" style="padding:14px 16px 14px 0;border-top:1px solid #d4d4d8;border-bottom:1px solid #d4d4d8;font-weight:bold;">9:00–9:30 PM</th>
                <td valign="top" style="padding:14px 0;border-top:1px solid #d4d4d8;border-bottom:1px solid #d4d4d8;">After-service fellowship</td>
              </tr>
            </tbody>
          </table>
          <p style="margin:18px 0 28px;"><strong><em>For high school graduates ages 18 and older.</em></strong></p>
          <h3 style="margin:28px 0 12px;font-size:20px;">Let's Stay Connected!</h3>
          <p>Follow us for upcoming services, events, inspiring messages, and everything happening at ECHO.</p>
          <ul style="padding-left:24px;">
            <li><a href="https://www.instagram.com/fgaimecho/" style="color:#18181b;">Follow us on Instagram</a></li>
            <li><a href="https://www.facebook.com/fgaimecho" style="color:#18181b;">Follow us on Facebook</a></li>
            <li><a href="https://fgaimecho.com/" style="color:#18181b;">Visit our Website</a></li>
          </ul>
          <p>We can't wait to get to know you and walk this journey of faith together!</p>
          <p style="margin-top:28px;"><strong>Echo Heaven, Echo the Gospel!</strong></p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
          const sent = await request('https://api.resend.com/emails', {
            method: 'POST', headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `echo-welcome-${job.id}` },
            body: JSON.stringify({ from: sender, to: [job.email], subject: 'Welcome to ECHO!', text, html }),
            signal: AbortSignal.timeout(10000),
          })
          if (!sent.ok) { console.error('Welcome email provider rejected request', sent.status); continue }
          accepted++
          const finished = await rpc('echo_finish_registration_welcome', { p_registration_id: job.id, p_attempt: job.attempt })
          if (!finished.ok) throw new Error('Welcome acceptance could not be recorded')
        }
      } catch { console.error('Welcome email deferred; registration remains saved') }
    } else { console.error('Welcome email configuration missing; messages remain queued') }
    return retry ? json({ accepted }) : json({ id: input.p_request_id })
  }
}
