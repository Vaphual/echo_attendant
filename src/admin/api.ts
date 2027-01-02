import { z } from 'zod'
import { getSupabaseConfig } from '@/lib/submission'

export class AdminError extends Error {
  readonly expired: boolean
  constructor(message: string, expired = false) { super(message); this.name = 'AdminError'; this.expired = expired }
}
const recordSchema = z.object({
  id: z.string(), role: z.enum(['admin', 'member']), created_at: z.string(), first_name: z.string(), middle_name: z.string().nullable(), last_name: z.string(), nickname: z.string().nullable(),
  date_of_birth: z.string(), phone: z.string(), email: z.string(), street: z.string(), apartment: z.string().nullable(), city: z.string(), state: z.string(), zip: z.string(), country: z.string(),
})
export type AdminRecord = z.infer<typeof recordSchema>
const dashboardSchema = z.object({ records: z.array(recordSchema), total: z.number(), totalAll: z.number(), today: z.number(), thisMonth: z.number(), page: z.number(), pageSize: z.number() })
export type DashboardData = z.infer<typeof dashboardSchema>
async function rpc(name: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  const config = getSupabaseConfig()
  if (!config) throw new AdminError('Supabase is not configured for this deployment. Add the project URL and publishable key, then rebuild.')
  let response: Response
  try { response = await fetch(`${config.url}/rest/v1/rpc/${name}`, { method: 'POST', cache: 'no-store', headers: { apikey: config.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000) }) }
  catch (error) { if (signal?.aborted) throw error; throw new AdminError('Unable to reach ECHO. Check your connection and try again.') }
  let data: unknown
  try { data = await response.json() } catch { throw new AdminError('The server returned an unexpected response. Please try again.') }
  if (!response.ok) {
    const code = data && typeof data === 'object' && 'code' in data ? data.code : ''
    if (code === 'PGRST202' || code === '42P01' || code === '42883' || code === '42703') throw new AdminError(name === 'echo_admin_set_password' ? 'Admin password setup is incomplete. Run 202612310006_admin_member_passwords.sql in the ECHO Supabase SQL Editor.' : name === 'echo_admin_set_role' ? 'User roles need setup. Run 202612310005_user_roles.sql in the ECHO Supabase SQL Editor.' : 'Admin setup is incomplete. Apply the admin and user-role migrations in the ECHO Supabase SQL Editor.')
    if (name === 'echo_admin_set_password' && code === '23505') throw new AdminError('An admin login already uses this email. Check for duplicate registration records.')
    if (name === 'echo_admin_set_password' && code === '22023') throw new AdminError('The record must have the admin role. Use a password of at least 12 characters and at most 72 UTF-8 bytes.')
    if (name === 'echo_admin_set_password' && code === 'P0002') throw new AdminError('This registration no longer exists. Refresh the dashboard.')
    if (name === 'echo_admin_set_role' && code === 'P0002') throw new AdminError('This registration no longer exists. Refresh the dashboard.')
    if (name === 'echo_admin_accept_invitation' && code === '22023') throw new AdminError('Use at least 12 characters and at most 72 UTF-8 bytes for your password.')
    if (name === 'echo_admin_set_role' && code === '22023') throw new AdminError('Choose admin or member as the user role.')
    if (code === '28000' || response.status === 401 || response.status === 403) throw new AdminError('Your session has expired. Please sign in again.', true)
    throw new AdminError(name === 'echo_admin_accept_invitation' ? 'Your password could not be saved. Please try again.' : name === 'echo_admin_set_role' ? 'The user role could not be updated. Please try again.' : name === 'echo_admin_set_password' ? 'The dashboard password could not be saved. Please try again.' : 'Unable to load administrator data. Please try again.')
  }
  return data
}
export async function login(username: string, password: string) {
  const result = z.object({ ok: z.boolean(), token: z.string().regex(/^[a-f0-9]{64}$/).optional(), error: z.string().optional() }).safeParse(await rpc('echo_admin_login', { p_username: username, p_password: password }))
  if (!result.success) throw new AdminError('The login service returned an unexpected response.')
  if (!result.data.ok || !result.data.token) throw new AdminError(result.data.error === 'locked' ? 'Too many failed attempts. Please try again in 15 minutes.' : result.data.error === 'unavailable' ? 'Administrator access has not been set up yet.' : 'Invalid username or password.')
  return result.data.token
}
export async function loadRegistrations(token: string, search: string, page: number, signal?: AbortSignal) {
  const result = dashboardSchema.safeParse(await rpc('echo_admin_registrations', { p_token: token, p_search: search, p_page: page }, signal))
  if (!result.success) throw new AdminError('The dashboard data is missing valid user roles. Apply 202612310005_user_roles.sql in the ECHO Supabase SQL Editor, then refresh.')
  return result.data
}
export async function logout(token: string) { await rpc('echo_admin_logout', { p_token: token }) }

export type UserRole = AdminRecord['role']
export async function updateRole(token: string, id: string, role: UserRole) {
  const result = z.object({ id: z.string(), role: z.enum(['admin', 'member']), sessionRevoked: z.boolean().optional(), invitationStatus: z.enum(['sent', 'failed']).optional() }).safeParse(role === 'admin' ? await sendInvitation(token, id, true) : await rpc('echo_admin_set_role', { p_token: token, p_registration_id: id, p_role: role }))
  if (!result.success || result.data.id !== id || result.data.role !== role) throw new AdminError('The server did not confirm the role change. Refresh before trying again.')
  return result.data
}

export async function setAdminPassword(token: string, id: string, password: string) {
  const result = z.object({ id: z.string(), username: z.string(), sessionRevoked: z.boolean() }).safeParse(await rpc('echo_admin_set_password', { p_token: token, p_registration_id: id, p_password: password }))
  if (!result.success || result.data.id !== id) throw new AdminError('The server did not confirm the password change. Please try again.')
  return result.data
}

export async function sendInvitation(token: string, id: string, promote = false) {
  const config = getSupabaseConfig()
  if (!config) throw new AdminError('Supabase is not configured for this deployment.')
  let response: Response
  try {
    response = await fetch(`${config.url}/functions/v1/admin-invitations`, {
      method: 'POST', cache: 'no-store', headers: { apikey: config.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, registrationId: id, promote }), signal: AbortSignal.timeout(40000),
    })
  } catch {
    // A failed OPTIONS preflight hides the gateway's response from the POST.
    // A simple GET can identify a missing deployment without changing roles or sending email.
    let status = 0
    try {
      const diagnostic = await fetch(`${config.url}/functions/v1/admin-invitations`, { method: 'GET', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(5000) })
      status = diagnostic.status
    } catch { /* Browser origin restrictions or a network outage can also block this read. */ }
    if (status === 404) throw new AdminError('The admin-invitations Edge Function is not deployed in this Supabase project. Deploy it before promoting a member to admin.')
    if (status === 401) throw new AdminError('The invitation function is rejecting requests before ECHO can verify your session. Deploy it with verify_jwt = false using the project’s supabase/config.toml.')
    if (status === 503) throw new AdminError('The invitation function is unavailable. Check its logs and the APP_BASE_URL, RESEND_API_KEY, and INVITE_FROM_EMAIL secrets in Supabase.')
    throw new AdminError('Could not reach the invitation function. Check that it is deployed and that your website’s exact origin is in APP_BASE_URL or ALLOWED_ORIGINS. Refresh the dashboard to confirm the saved role before retrying.')
  }
  let data: unknown
  try { data = await response.json() } catch { throw new AdminError('The invitation service is unavailable. Check that the Edge Function is deployed.') }
  if (!response.ok) {
    if (response.status === 404 && data && typeof data === 'object' && 'code' in data && data.code === 'NOT_FOUND') throw new AdminError('The admin-invitations Edge Function is not deployed in this Supabase project. Deploy it before promoting a member to admin.')
    const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' ? data.error : 'The invitation service is unavailable. Check its deployment and secrets.'
    throw new AdminError(message, response.status === 401)
  }
  const result = z.object({ id: z.string(), role: z.literal('admin'), sessionRevoked: z.boolean(), invitationStatus: z.enum(['sent', 'failed']) }).safeParse(data)
  if (!result.success || result.data.id !== id) throw new AdminError('Could not confirm the invitation. Refresh the dashboard before trying again.')
  return result.data
}

export async function acceptInvitation(token: string, password: string) {
  const result = z.object({ ok: z.boolean(), username: z.string().optional() }).safeParse(await rpc('echo_admin_accept_invitation', { p_invitation_token: token, p_password: password }))
  if (!result.success) throw new AdminError('The invitation service returned an unexpected response.')
  if (!result.data.ok || !result.data.username) throw new AdminError('This invitation is invalid, expired, or already used. Ask an ECHO administrator to send a new invitation.')
  return result.data.username
}
