import { lazy, Suspense } from 'react'
import App from './App'
const CreatePasswordPage = lazy(() => import('./admin/CreatePasswordPage'))
const AdminPage = lazy(() => import('./admin/AdminPage'))
export default function Root() {
  if (window.location.pathname.replace(/\/$/, '') === '/admin/create-password') return <Suspense fallback={<div role="status">Loading ECHO…</div>}><CreatePasswordPage /></Suspense>
  return /^\/admin(?:\/|$)/.test(window.location.pathname)
    ? <Suspense fallback={<div className="min-h-screen grid place-items-center text-white" role="status">Loading ECHO admin…</div>}><AdminPage /></Suspense>
    : <App />
}
