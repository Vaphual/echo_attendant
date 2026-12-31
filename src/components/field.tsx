import type { ReactNode } from 'react'
export function Field({ id, label, optional, error, children, className = '' }: { id: string; label: string; optional?: boolean; error?: string; children: ReactNode; className?: string }) {
  return <div className={`field ${className}`}><label htmlFor={id}>{label}{optional ? <span className="optional">Optional</span> : <span className="required" aria-label="required">*</span>}</label>{children}{error && <p id={`${id}-error`} className="field-error" role="alert">{error}</p>}</div>
}
