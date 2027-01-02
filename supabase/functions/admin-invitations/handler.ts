type Environment = { get: (name: string) => string | undefined }
type Dependencies = { env: Environment; fetch: typeof fetch }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)

export function invitationHandler({ env, fetch: request }: Dependencies) {
  return async (req: Request): Promise<Response> => {
    let base: URL
    try {
      base = new URL(env.get('APP_BASE_URL') || '')
      if ((base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname))) || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw new Error('Invalid URL')
    } catch { return Response.json({ error: 'Email invitations are not configured. Ask the ECHO team to configure the Edge Function secrets.' }, { status: 503 }) }
    const origin = req.headers.get('Origin')
    const allowed = new Set([base.origin, ...(env.get('ALLOWED_ORIGINS') || '').split(',').map(value => value.trim()).filter(Boolean)])
    if (origin && !allowed.has(origin)) return Response.json({ error: 'Origin is not allowed.' }, { status: 403 })
    const headers = { 'Access-Control-Allow-Origin': origin || base.origin, 'Access-Control-Allow-Headers': 'apikey, content-type, authorization, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store', Vary: 'Origin' }
    const json = (body: unknown, status = 200) => Response.json(body, { status, headers })
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
    const resendKey = env.get('RESEND_API_KEY')?.trim()
    const sender = env.get('INVITE_FROM_EMAIL')?.trim()
    const supabaseUrl = env.get('SUPABASE_URL')
    let serverKey = env.get('SUPABASE_SERVICE_ROLE_KEY')
    try { serverKey = JSON.parse(env.get('SUPABASE_SECRET_KEYS') || '{}').default || serverKey } catch { /* Legacy projects use the built-in service role key. */ }
    if (!sender) return json({ error: 'INVITE_FROM_EMAIL is empty. Set it in Supabase Edge Function secrets to ECHO <no-reply@your-verified-domain.com>, using your actual verified Resend domain.' }, 503)
    const senderAddress = sender.includes('<') ? sender.match(/^[^<>\r\n]+<([^<>\s]+)>$/)?.[1] : sender
    if (/[\r\n]/.test(sender) || !senderAddress || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(senderAddress)) return json({ error: 'INVITE_FROM_EMAIL must be a valid sender address, such as ECHO <no-reply@your-verified-domain.com>. Use your verified Resend domain.' }, 503)
    if (!resendKey) return json({ error: 'RESEND_API_KEY is empty. Add your Resend sending API key in Supabase Edge Function secrets.' }, 503)
    if (!supabaseUrl || !serverKey) return json({ error: 'The invitation function is missing its Supabase server credentials. Check the Edge Function deployment.' }, 503)
    let input: { token?: unknown; registrationId?: unknown; promote?: unknown }
    try {
      if (Number(req.headers.get('Content-Length') || 0) > 2048) return json({ error: 'Invalid request.' }, 400)
      const text = await req.text()
      if (text.length > 2048) return json({ error: 'Invalid request.' }, 400)
      input = JSON.parse(text)
      if (!input || typeof input !== 'object') throw new Error('Invalid request')
    } catch { return json({ error: 'Invalid request.' }, 400) }
    if (typeof input.token !== 'string' || !/^[a-f0-9]{64}$/.test(input.token) || typeof input.registrationId !== 'string' || !uuid.test(input.registrationId) || typeof input.promote !== 'boolean') return json({ error: 'Invalid request.' }, 400)
    const rpc = async (name: string, body: unknown) => {
      const rpcHeaders: Record<string, string> = { apikey: serverKey!, 'Content-Type': 'application/json' }
      if (!serverKey!.startsWith('sb_secret_')) rpcHeaders.Authorization = `Bearer ${serverKey}`
      return request(`${supabaseUrl}/rest/v1/rpc/${name}`, { method: 'POST', headers: rpcHeaders, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) })
    }
    const invitationToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
    let prepared: { id: string; email: string; role: string }
    try {
      const response = await rpc('echo_admin_prepare_invitation', { p_token: input.token, p_registration_id: input.registrationId, p_invitation_token: invitationToken, p_promote: input.promote })
      const data = await response.json()
      if (!response.ok) {
        if (data.code === '28000') return json({ error: 'Your session has expired. Please sign in again.', expired: true }, 401)
        if (data.code === 'P0001') return json({ error: 'Wait one minute before sending another invitation.' }, 429)
        if (data.code === '23505') return json({ error: 'An administrator login already uses this email. Check for duplicate registrations.' }, 409)
        if (data.code === 'P0002') return json({ error: 'This registration no longer exists. Refresh the dashboard.' }, 404)
        return json({ error: 'The invitation could not be prepared. Check the invitation migration and the record’s role.' }, 400)
      }
      if (data.id !== input.registrationId || data.role !== 'admin' || typeof data.email !== 'string') throw new Error('Unexpected response')
      prepared = data
    } catch { return json({ error: 'Could not confirm the role change. Refresh the dashboard before trying again.' }, 503) }
    const link = new URL('/admin/create-password', base)
    link.hash = new URLSearchParams({ token: invitationToken }).toString()
    let sent = false
    try {
      const response = await request('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `echo-admin-${invitationToken}` },
        body: JSON.stringify({ from: sender, to: [prepared.email], subject: 'Create your ECHO administrator password',
          text: `You have been invited to the ECHO admin dashboard. Create your password: ${link.href}\n\nThis link expires in 24 hours and can be used once. If you were not expecting this invitation, ignore this email.`,
          html: `<h1>Welcome to ECHO</h1><p>You have been invited to the ECHO admin dashboard.</p><p><a href="${escapeHtml(link.href)}">Create your password</a></p><p>This link expires in 24 hours and can be used once. If you were not expecting this invitation, ignore this email.</p>` }),
        signal: AbortSignal.timeout(10000),
      })
      sent = response.ok
    } catch { /* A timeout is uncertain delivery. Resending replaces the previous link. */ }
    try { await rpc('echo_admin_mark_invitation', { p_invitation_token: invitationToken, p_sent: sent }) } catch { /* The provider result remains authoritative for this request. */ }
    // A failed email must still report the committed role, so the dashboard stays accurate.
    return json({ id: prepared.id, role: 'admin', sessionRevoked: false, invitationStatus: sent ? 'sent' : 'failed' })
  }
}
