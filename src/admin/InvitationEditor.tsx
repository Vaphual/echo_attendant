import { useState } from 'react'
import { LoaderCircle, Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AdminError, sendInvitation, type AdminRecord } from './api'

type Props = { record: AdminRecord; token: string; onExpired: (message: string) => void }
export default function InvitationEditor({ record, token, onExpired }: Props) {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  async function resend() {
    if (pending) return
    setPending(true); setMessage(''); setError('')
    try {
      const result = await sendInvitation(token, record.id)
      if (result.invitationStatus === 'sent') setMessage(`Create-password email sent to ${record.email}. The link expires in 24 hours. Check the inbox and spam folder.`)
      else setError('Email delivery could not be confirmed. Check the email service configuration and try again after one minute.')
    } catch (reason) {
      if (reason instanceof AdminError && reason.expired) onExpired(reason.message)
      else setError(reason instanceof Error ? reason.message : 'The invitation could not be sent.')
    } finally { setPending(false) }
  }
  return <section className="admin-password-editor" aria-label="Administrator invitation"><div className="admin-role-heading"><Mail size={17} /><div><h3>Create-password invitation</h3><p>Send a secure link to {record.email}. Each new invitation replaces the previous link. Allow one minute between emails.</p></div></div>{error && <p className="admin-error" role="alert">{error}</p>}{message && <p className="admin-password-success" role="status">{message}</p>}<Button type="button" variant="outline" disabled={pending} onClick={resend}>{pending ? <><LoaderCircle className="animate-spin" />Sending…</> : 'Resend invitation'}</Button></section>
}
