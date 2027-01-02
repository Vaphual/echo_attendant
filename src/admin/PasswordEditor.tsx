import { useState, type FormEvent } from 'react'
import { KeyRound, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AdminError, setAdminPassword, type AdminRecord } from './api'
import { passwordIssue } from './password'

type Props = { record: AdminRecord; token: string; onExpired: (message: string) => void }
export default function PasswordEditor({ record, token, onExpired }: Props) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  async function save(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    setError(''); setSuccess('')
    const issue = passwordIssue(password)
    if (issue) { setError(issue); return }
    if (password !== confirmation) { setError('Passwords do not match.'); return }
    setPending(true)
    try {
      const result = await setAdminPassword(token, record.id, password)
      setPassword(''); setConfirmation('')
      if (result.sessionRevoked) onExpired('Password saved. Sign in again with your new password.')
      else setSuccess(`Password saved. ${result.username} can now sign in at /admin.`)
    } catch (reason) {
      if (reason instanceof AdminError && reason.expired) onExpired(reason.message)
      else setError(reason instanceof Error ? reason.message : 'Unable to save the password.')
    } finally { setPending(false) }
  }
  return <section className="admin-password-editor" aria-label="Administrator password setup"><div className="admin-role-heading"><KeyRound size={17} /><div><h3>Dashboard password</h3><p>Create or reset this administrator’s password. Resetting it signs out their existing sessions.</p></div></div><form onSubmit={save}><label htmlFor="record-admin-email">Sign-in email</label><Input id="record-admin-email" name="username" type="email" autoComplete="username" value={record.email.toLowerCase().trim()} readOnly /><label htmlFor="new-admin-password">New password</label><Input id="new-admin-password" type="password" autoComplete="new-password" placeholder="At least 12 characters" value={password} onChange={event => { setPassword(event.target.value); setSuccess('') }} required minLength={12} maxLength={72} disabled={pending} /><label htmlFor="confirm-admin-password">Confirm password</label><Input id="confirm-admin-password" type="password" autoComplete="new-password" placeholder="Re-enter the new password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required minLength={12} maxLength={72} disabled={pending} />{error && <p className="admin-error" role="alert">{error}</p>}{success && <p className="admin-password-success" role="status">{success}</p>}<Button type="submit" disabled={pending}>{pending ? <><LoaderCircle className="animate-spin" />Saving password…</> : 'Save dashboard password'}</Button></form></section>
}
