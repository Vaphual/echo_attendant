import { registrationSchema, type Registration } from './registration'

export class SubmissionError extends Error {
  readonly kind: 'configuration' | 'validation' | 'conflict' | 'network' | 'server'
  constructor(message: string, kind: SubmissionError['kind']) {
    super(message)
    this.name = 'SubmissionError'
    this.kind = kind
  }
}

type Environment = Record<string, string | undefined>
type Options = { environment?: Environment; fetcher?: typeof fetch }

export function getSupabaseConfig(environment: Environment = import.meta.env ?? {}) {
  const url = environment.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '')
  const key = environment.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  let parsed: URL
  try { parsed = new URL(url || '') } catch { return null }
  const local = ['localhost', '127.0.0.1'].includes(parsed.hostname)
  if ((parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') return null
  if (!key?.startsWith('sb_publishable_') || key.includes('YOUR_') || url?.includes('YOUR_')) return null
  return { url: parsed.origin, key }
}

export async function submitRegistration(data: Registration, requestId: string, options: Options = {}) {
  const config = getSupabaseConfig(options.environment)
  if (!config) throw new SubmissionError('Registration is not available yet. Please contact the ECHO team to finish connecting the registration service.', 'configuration')
  const validated = registrationSchema.safeParse(data)
  if (!validated.success || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) throw new SubmissionError('Please review your registration details and try again.', 'validation')
  let response: Response
  try {
    response = await (options.fetcher || fetch)(`${config.url}/rest/v1/rpc/submit_registration`, {
      method: 'POST',
      headers: { apikey: config.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_registration: validated.data, p_request_id: requestId }),
      signal: AbortSignal.timeout(15000),
    })
  } catch { throw new SubmissionError('We could not reach the registration service. Please check your connection and try again. Your information is still here.', 'network') }
  if (!response.ok) {
    let code = ''
    let message = ''
    try {
      const error: unknown = await response.json()
      if (error && typeof error === 'object') {
        if ('code' in error && typeof error.code === 'string') code = error.code
        if ('message' in error && typeof error.message === 'string') message = error.message
      }
    } catch { /* Non-JSON gateway responses use the generic error below. */ }
    const missingSetup = code === 'PGRST202' || code === 'PGRST204' || code === '42703'
      || (code === '22023' && message === 'Invalid registration fields.')
    if (missingSetup) {
      throw new SubmissionError(import.meta.env?.DEV
        ? 'Supabase needs the nickname setup update. Run supabase/repair_registration_setup.sql in the ECHO project’s SQL Editor, then try again. Your information is still here.'
        : 'Registration is temporarily unavailable while its setup is completed. Please contact the ECHO team. Your information is still here.', 'configuration')
    }
    if (response.status === 409) throw new SubmissionError('An earlier registration was saved using this request. Refresh the page to start a different registration.', 'conflict')
    throw new SubmissionError('Your registration could not be saved. Please try again shortly. Your information is still here.', 'server')
  }
  let result: unknown
  try { result = await response.json() } catch { throw new SubmissionError('The registration service did not confirm your save. Please try again. Your information is still here.', 'server') }
  if (!result || typeof result !== 'object' || !('id' in result) || result.id !== requestId) throw new SubmissionError('The registration service did not confirm your save. Please try again. Your information is still here.', 'server')
  return { id: requestId }
}
