import { useState } from 'react'
import { LoaderCircle, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AdminError, updateRole, type AdminRecord, type UserRole } from './api'

type Props = { record: AdminRecord; token: string; onUpdated: (id: string, role: UserRole, sessionRevoked?: boolean, invitationStatus?: 'sent' | 'failed') => void; onExpired: (message: string) => void }
export default function RoleEditor({ record, token, onUpdated, onExpired }: Props) {
  const [draft, setDraft] = useState<UserRole>(record.role)
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    if (pending) return
    setPending(true); setError('')
    try { const saved = await updateRole(token, record.id, draft); onUpdated(saved.id, saved.role, saved.sessionRevoked, saved.invitationStatus); setConfirming(false) }
    catch (reason) {
      if (reason instanceof AdminError && reason.expired) onExpired(reason.message)
      else setError(reason instanceof Error ? reason.message : 'The role could not be updated.')
    } finally { setPending(false) }
  }
  return <section className="admin-role-editor" aria-label="User role management"><div className="admin-role-heading"><ShieldCheck size={17} /><div><h3>User role</h3><p>New registrations start as members. Only administrators can change roles. Promoting to admin sends a create-password email.</p></div></div><label htmlFor="registration-role">Role</label><div className="admin-role-controls"><select id="registration-role" className="form-input" value={draft} disabled={pending} onChange={event => { setDraft(event.target.value as UserRole); setConfirming(false); setError('') }}><option value="member">Member</option><option value="admin">Admin</option></select><Button type="button" variant="outline" disabled={pending || draft === record.role} onClick={() => setConfirming(true)}>Save role</Button></div>{confirming && <div className="admin-role-confirm"><p>Change {record.first_name} {record.last_name}’s role from <strong>{record.role}</strong> to <strong>{draft}</strong>?</p><div><Button type="button" variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>Cancel</Button><Button type="button" disabled={pending} onClick={save}>{pending ? <><LoaderCircle className="animate-spin" />Saving…</> : 'Confirm role change'}</Button></div></div>}{error && <p className="admin-error" role="alert">{error}</p>}</section>
}
