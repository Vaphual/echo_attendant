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

const missingRegistrationFunction = () => new SubmissionError(import.meta.env?.DEV
  ? 'The register Edge Function is not deployed in this Supabase project. From the attendent folder, run npx supabase functions deploy register --project-ref YOUR_PROJECT_REF, then try again. Your information is still here.'
  : 'Registration is unavailable because its service has not been deployed yet. Please contact the ECHO team. Your information is still here.', 'configuration')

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
    response = await (options.fetcher || fetch)(`${config.url}/functions/v1/register`, {
      method: 'POST',
      headers: { apikey: config.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_registration: validated.data, p_request_id: requestId }),
      signal: AbortSignal.timeout(30000),
    })
  } catch {
    // A missing function returns a failed OPTIONS preflight, which browsers hide
    // as a network error. A simple GET can identify it without saving or emailing.
    let diagnosticStatus = 0
    try {
      const diagnostic = await (options.fetcher || fetch)(`${config.url}/functions/v1/register`, {
        method: 'GET', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(5000),
      })
      diagnosticStatus = diagnostic.status
    } catch { /* An offline connection or disallowed origin can also block this read. */ }
    if (diagnosticStatus === 404) throw missingRegistrationFunction()
    throw new SubmissionError('We could not reach the registration service. Please check your connection and try again. Your information is still here.', 'network')
  }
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
    if (response.status === 404 && code === 'NOT_FOUND') throw missingRegistrationFunction()
    const missingSetup = code === 'PGRST202' || code === 'PGRST204' || code === '42703'
      || (code === '22023' && message === 'Invalid registration fields.')
    if (missingSetup) {
      throw new SubmissionError(import.meta.env?.DEV
        ? 'Supabase needs the nickname setup update. Run supabase/repair_registration_setup.sql in the ECHO project’s SQL Editor, then try again. Your information is still here.'
        : 'Registration is temporarily unavailable while its setup is completed. Please contact the ECHO team. Your information is still here.', 'configuration')
    }
    if (response.status === 409 && code === 'REGISTRATION_EXISTS') throw new SubmissionError('This email address is already registered. Please contact the ECHO team if you need to update your details.', 'conflict')
    if (response.status === 409) throw new SubmissionError('An earlier registration was saved using this request. Refresh the page to start a different registration.', 'conflict')
    throw new SubmissionError('Your registration could not be saved. Please try again shortly. Your information is still here.', 'server')
  }
  let result: unknown
  try { result = await response.json() } catch { throw new SubmissionError('The registration service did not confirm your save. Please try again. Your information is still here.', 'server') }
  if (!result || typeof result !== 'object' || !('id' in result) || result.id !== requestId) throw new SubmissionError('The registration service did not confirm your save. Please try again. Your information is still here.', 'server')
  return { id: requestId }
}
