import { lazy, Suspense, useState, type Ref } from 'react'
import { CalendarDays } from 'lucide-react'
const Calendar = lazy(() => import('@/components/ui/calendar'))
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatDob, parseDob, today } from '@/lib/registration'
export function DatePicker({ ref, value, onChange, onBlur, invalid }: { ref?: Ref<HTMLInputElement>; value: string; onChange: (value: string) => void; onBlur: () => void; invalid: boolean }) {
  const [open, setOpen] = useState(false)
  return <div className="input-with-icon date-input"><Input ref={ref} id="dateOfBirth" value={value} onChange={event => onChange(event.target.value)} onBlur={onBlur} placeholder="MM/DD/YYYY" autoComplete="bday" inputMode="numeric" maxLength={10} aria-required="true" aria-invalid={invalid} aria-describedby={invalid ? 'dateOfBirth-error' : undefined} />
    <Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><button type="button" className="calendar-trigger" aria-label="Choose date of birth"><CalendarDays size={17} /></button></PopoverTrigger><PopoverContent className="calendar-content"><Suspense fallback={<p className="p-4 text-sm text-slate-500" role="status">Loading calendar…</p>}><Calendar mode="single" selected={parseDob(value)} defaultMonth={parseDob(value) || new Date(2000, 0)} onSelect={date => { if (date) { onChange(formatDob(date)); onBlur(); setOpen(false) } }} captionLayout="dropdown" startMonth={new Date(1900, 0)} endMonth={today()} disabled={{ after: today() }} autoFocus /></Suspense></PopoverContent></Popover>
  </div>
}
