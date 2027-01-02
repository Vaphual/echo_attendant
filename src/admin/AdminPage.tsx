import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, CalendarDays, ChevronLeft, ChevronRight, Eye, EyeOff, LayoutDashboard, LoaderCircle, LockKeyhole, LogOut, RefreshCw, Search, ShieldCheck, Users, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { AdminError, login, loadRegistrations, logout, type AdminRecord, type DashboardData, type UserRole } from './api'
import RoleEditor from './RoleEditor'
import InvitationEditor from './InvitationEditor'
import './admin.css'

const fullName = (record: AdminRecord) => [record.first_name, record.middle_name, record.last_name].filter(Boolean).join(' ')
const dateLabel = (value: string) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value.length === 10 ? `${value}T12:00:00` : value))
function Brand() { return <a href="/" className="admin-brand" aria-label="ECHO registration home"><img src="/echo-logo.jpg" alt="ECHO" /><span>ADMIN</span></a> }
export default function AdminPage() {
  // Session tokens stay in memory. Refreshing or closing the page requires a new login.
  const [token, setToken] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [error, setError] = useState('')
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const [roleNotice, setRoleNotice] = useState('')
  const [selected, setSelected] = useState<AdminRecord | null>(null)
  const clearSession = useCallback(() => { setToken(''); setData(null); setSelected(null); setPassword(''); setSearch(''); setQuery(''); setPage(1); setLoading(false); setRoleNotice('') }, [])
  useEffect(() => {
    if (!token) return
    const timer = window.setTimeout(() => { clearSession(); setError('Your session has expired. Please sign in again.') }, 8 * 60 * 60 * 1000)
    return () => window.clearTimeout(timer)
  }, [token, clearSession])
  useEffect(() => { document.title = 'Admin · ECHO'; return () => { document.title = 'Registration · ECHO' } }, [])
  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    loadRegistrations(token, search, page, controller.signal).then(result => { if (!controller.signal.aborted) setData(result) }).catch(reason => {
      if (controller.signal.aborted) return
      if (reason instanceof AdminError && reason.expired) clearSession()
      setError(reason instanceof Error ? reason.message : 'Unable to load registrations.')
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [token, search, page, refresh, clearSession])
  function roleUpdated(id: string, role: UserRole, sessionRevoked = false, invitationStatus?: 'sent' | 'failed') {
    if (sessionRevoked) { clearSession(); setError('Your administrator access was removed. Please sign in with an administrator account.'); return }
    setData(current => current ? { ...current, records: current.records.map(record => record.id === id ? { ...record, role } : record) } : current)
    setSelected(current => current?.id === id ? { ...current, role } : current)
    setRoleNotice(`User role updated to ${role}.${invitationStatus === 'sent' ? ' Create-password email sent. Ask the recipient to check their inbox and spam folder.' : invitationStatus === 'failed' ? ' The invitation email could not be confirmed. Use Resend invitation below after one minute.' : ''}`)
  }
  function roleSessionExpired(message: string) { clearSession(); setError(message) }
  function beginLoad() { setLoading(true); setError(''); setData(null) }
  function refreshData() { beginLoad(); setRefresh(value => value + 1) }
  async function signIn(event: FormEvent) {
    event.preventDefault()
    if (signingIn) return
    setSigningIn(true); setError('')
    try { const session = await login(username.trim(), password); setPassword(''); beginLoad(); setToken(session) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to sign in.') }
    finally { setSigningIn(false) }
  }
  async function signOut() {
    setSigningOut(true); setError('')
    try { await logout(token); clearSession() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to sign out. Please try again.') }
    finally { setSigningOut(false) }
  }
  if (!token) return <div className="admin-login-page"><header className="admin-login-header"><Brand /><a href="/"><ArrowLeft size={15} />Back to registration</a></header><main className="admin-login-main"><div className="admin-login-intro"><span className="eyebrow">ECHO ADMINISTRATION</span><h1>A clear view of your community.</h1><p>Sign in to view and manage registration information.</p></div><section className="admin-login-card"><div className="admin-lock"><LockKeyhole size={23} /></div><h2>Admin sign in</h2><p>Authorized access to ECHO registrations.</p><form onSubmit={signIn}><label htmlFor="admin-username">Username or email</label><Input id="admin-username" autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} placeholder="admin or your email" required maxLength={254} disabled={signingIn} /><label htmlFor="admin-password">Password</label><div className="admin-password"><Input id="admin-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="Enter your password" required maxLength={256} disabled={signingIn} /><button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>{error && <p className="admin-error" role="alert">{error}</p>}<Button type="submit" disabled={signingIn} className="admin-sign-in">{signingIn ? <><LoaderCircle className="animate-spin" />Signing in…</> : <>Sign in<ArrowRight size={16} /></>}</Button></form><div className="admin-security"><ShieldCheck size={15} />Protected administrator access</div></section><p className="admin-login-footnote">ECHO · Good things start with connection.</p></main></div>
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : page
  return <div className="admin-layout"><aside className="admin-sidebar"><Brand /><p className="admin-nav-label">WORKSPACE</p><nav><a href="#overview"><LayoutDashboard size={17} />Overview</a><a href="#registrations"><Users size={17} />Registrations</a></nav><div className="admin-sidebar-bottom"><ShieldCheck size={17} /><div><strong>Administrator</strong><span>Restricted workspace</span></div></div></aside><div className="admin-workspace"><header className="admin-topbar"><span>Workspace <span>/</span> Registrations</span><div><a href="/">View registration form<ArrowRight size={13} /></a><Button type="button" variant="outline" onClick={signOut} disabled={signingOut}>{signingOut ? <LoaderCircle className="animate-spin" /> : <LogOut />}Sign out</Button></div></header><main className="admin-content"><section id="overview" className="admin-heading"><div><span className="eyebrow">YOUR COMMUNITY, AT A GLANCE</span><h1>Registration overview</h1><p>Every new connection, all in one place.</p></div><Button type="button" variant="outline" onClick={refreshData} disabled={loading}><RefreshCw className={loading ? 'animate-spin' : ''} />Refresh</Button></section><div className="admin-metrics"><div><span>Total registrations<Users size={17} /></span><strong>{data?.totalAll ?? '—'}</strong><p>All registrations received</p></div><div><span>Today<CalendarDays size={17} /></span><strong>{data?.today ?? '—'}</strong><p>Since midnight, database time</p></div><div><span>This month<LayoutDashboard size={17} /></span><strong>{data?.thisMonth ?? '—'}</strong><p>New connections this month</p></div></div>{error && <div className="admin-error" role="alert">{error}<button type="button" onClick={() => setError('')} aria-label="Dismiss error"><X size={15} /></button></div>}<section className="admin-records" id="registrations"><div className="admin-records-heading"><div><h2>Registrations</h2><p>Browse and review submitted information.</p></div><span className="admin-count">{data?.total ?? 0} records</span></div><form className="admin-search" onSubmit={event => { event.preventDefault(); if (loading) return; beginLoad(); setPage(1); setSearch(query.trim()); setRefresh(value => value + 1) }}><Search size={17} /><Input aria-label="Search registrations" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search names, nickname, email, phone or city…" maxLength={100} /><Button type="submit" variant="outline" disabled={loading}>Search</Button>{search && <Button type="button" variant="ghost" onClick={() => { beginLoad(); setSearch(''); setQuery(''); setPage(1) }}>Clear</Button>}</form><div className="admin-table-scroll"><table><thead><tr><th>Name</th><th>Contact</th><th>Location</th><th>Role</th><th>Registered</th><th><span className="sr-only">Details</span></th></tr></thead><tbody>{loading ? <tr><td colSpan={6}><div className="admin-table-status" role="status"><LoaderCircle className="animate-spin" />Loading registrations…</div></td></tr> : data?.records.length ? data.records.map(record => <tr key={record.id}><td><div className="admin-person"><span className="admin-avatar">{record.first_name[0]}{record.last_name[0]}</span><div><strong>{fullName(record)}</strong><span>{record.nickname || 'No nickname recorded'}</span></div></div></td><td><div className="admin-cell-stack"><span>{record.email}</span><small>{record.phone}</small></div></td><td><div className="admin-cell-stack"><span>{record.city}, {record.state}</span><small>{record.country}</small></div></td><td><span className="admin-role-badge" data-role={record.role}>{record.role}</span></td><td>{dateLabel(record.created_at)}</td><td><Button type="button" variant="ghost" onClick={() => { setRoleNotice(''); setSelected(record) }} aria-label={`View ${fullName(record)}`}>View<ArrowRight size={14} /></Button></td></tr>) : <tr><td colSpan={6}><div className="admin-table-status"><Users size={27} /><strong>{error ? 'Registrations could not be loaded' : search ? 'No matching registrations' : 'No registrations yet'}</strong><span>{error ? 'Use Refresh to try again.' : search ? 'Try another name, email or city.' : 'New submissions will appear here.'}</span></div></td></tr>}</tbody></table></div><div className="admin-pagination"><span>{data?.total ? `${(page - 1) * 25 + 1}–${Math.min(page * 25, data.total)} of ${data.total}` : '0 records'}</span><div><Button type="button" variant="outline" size="icon" aria-label="Previous page" disabled={loading || page <= 1} onClick={() => { beginLoad(); setPage(value => value - 1) }}><ChevronLeft /></Button><span>Page {page} of {pages}</span><Button type="button" variant="outline" size="icon" aria-label="Next page" disabled={loading || !data || page >= pages} onClick={() => { beginLoad(); setPage(value => value + 1) }}><ChevronRight /></Button></div></div></section><p className="admin-role-notice" role="status">{roleNotice}</p><p className="admin-footer-note"><ShieldCheck size={14} />Personal information is visible only within an authorized session.</p></main></div><Dialog open={Boolean(selected)} onOpenChange={open => { if (!open) setSelected(null) }}><DialogContent>{selected && <><DialogTitle className="modal-title">{fullName(selected)}</DialogTitle><DialogDescription className="modal-description">Registration details · {dateLabel(selected.created_at)}</DialogDescription><dl className="admin-details">{Object.entries({ Role: selected.role, Nickname: selected.nickname || '—', 'Date of birth': dateLabel(selected.date_of_birth), Email: selected.email, Phone: selected.phone, Address: [selected.street, selected.apartment, `${selected.city}, ${selected.state} ${selected.zip}`, selected.country].filter(Boolean).join(', '), 'Registration ID': selected.id }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><RoleEditor key={`${selected.id}:${selected.role}`} record={selected} token={token} onUpdated={roleUpdated} onExpired={roleSessionExpired} />{selected.role === 'admin' && <InvitationEditor key={selected.id} record={selected} token={token} onExpired={roleSessionExpired} />}{roleNotice && <p className="admin-role-notice" role="status">{roleNotice}</p>}</>}</DialogContent></Dialog></div>
}
