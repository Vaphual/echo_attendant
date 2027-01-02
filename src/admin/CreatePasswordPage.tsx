import { useEffect, useState, type FormEvent } from 'react'
import { CheckCircle2, LoaderCircle, LockKeyhole } from 'lucide-react'
import { Button } from '@/components/ui/button'
import PasswordInput from './PasswordInput'
import { acceptInvitation } from './api'
import { passwordIssue } from './password'
import './admin.css'

export default function CreatePasswordPage() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') || '')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  useEffect(() => {
    // Remove the secret from browser history. It is retained only in this page's memory.
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    document.title = 'Create password · ECHO'
    const meta = document.createElement('meta'); meta.name = 'referrer'; meta.content = 'no-referrer'; document.head.appendChild(meta)
    return () => { meta.remove(); document.title = 'Registration · ECHO' }
  }, [])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    setError('')
    const issue = passwordIssue(password)
    if (issue) { setError(issue); return }
    if (password !== confirmation) { setError('Passwords do not match.'); return }
    setPending(true)
    try { setEmail(await acceptInvitation(token, password)); setPassword(''); setConfirmation('') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Your password could not be saved.') }
    finally { setPending(false) }
  }
  const validToken = /^[a-f0-9]{64}$/.test(token)
  return <main className="admin-invite-page"><section className="admin-invite-card"><img className="admin-invite-logo" src="/echo-logo.jpg" alt="ECHO" />{email ? <><CheckCircle2 size={36} className="admin-invite-icon" /><h1>Password created</h1><p>You can now sign in to the admin dashboard with {email} and your new password.</p><Button asChild><a href="/admin">Go to admin sign in</a></Button></> : <><LockKeyhole size={30} className="admin-invite-icon" /><h1>Create your password</h1><p>Welcome to ECHO. Choose a password for your administrator account. Your invitation expires after 24 hours.</p>{!validToken ? <p className="admin-error" role="alert">This invitation link is missing or invalid. Open the full link in your email, or ask an ECHO administrator to resend it.</p> : <form onSubmit={submit}><label htmlFor="invite-password">New password</label><PasswordInput id="invite-password" visibilityLabel="new password" autoComplete="new-password" placeholder="At least 12 characters" minLength={12} required value={password} disabled={pending} onChange={event => setPassword(event.target.value)} /><label htmlFor="invite-confirmation">Confirm password</label><PasswordInput id="invite-confirmation" visibilityLabel="confirm password" autoComplete="new-password" required value={confirmation} disabled={pending} onChange={event => setConfirmation(event.target.value)} />{error && <p className="admin-error" role="alert">{error}</p>}<Button type="submit" disabled={pending}>{pending ? <><LoaderCircle className="animate-spin" />Creating password…</> : 'Create password'}</Button></form>}</>}</section></main>
}
