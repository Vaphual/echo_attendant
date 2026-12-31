import { z } from 'zod'
export function formatPhone(value: string) {
  const digits = value.replace(/\D/g, '').slice(0, 10)
  if (digits.length <= 3) return digits.length ? `(${digits}` : ''
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
}
export function parseDob(value: string): Date | undefined {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value)
  if (!match) return undefined
  const [, mm, dd, yyyy] = match
  const date = new Date(Number(yyyy), Number(mm) - 1, Number(dd))
  return date.getFullYear() === Number(yyyy) && date.getMonth() === Number(mm) - 1 && date.getDate() === Number(dd) && Number(yyyy) >= 1900 ? date : undefined
}
export function formatDob(date: Date) { return `${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}/${date.getFullYear()}` }
export function today() { const date = new Date(); date.setHours(0, 0, 0, 0); return date }
const required = (label: string) => z.string().trim().min(1, `${label} is required.`).max(150, 'Please use 150 characters or fewer.')
export const registrationSchema = z.object({
  firstName: required('First name'), middleName: z.string().trim().max(150), lastName: required('Last name'), nickname: required('Nickname'),
  dateOfBirth: required('Date of birth').refine(value => !!parseDob(value), 'Enter a valid date in MM/DD/YYYY format (1900 or later).').refine(value => !parseDob(value) || parseDob(value)! <= today(), 'Date of birth cannot be in the future.'),
  phone: z.string().regex(/^\(\d{3}\) \d{3}-\d{4}$/, 'Enter a valid 10-digit US phone number.'),
  email: z.email('Enter a valid email address.').max(254),
  street: required('Street address'), apartment: z.string().trim().max(150), city: required('City'), state: required('State / region'), zip: required('ZIP / postal code'), country: required('Country'),
}).superRefine((data, ctx) => {
  if (data.country === 'US' ? !/^\d{5}(-\d{4})?$/.test(data.zip) : !/^[\p{L}\p{N}][\p{L}\p{N} -]{1,11}$/u.test(data.zip)) ctx.addIssue({ code: 'custom', path: ['zip'], message: data.country === 'US' ? 'Enter a 5-digit ZIP code or ZIP+4.' : 'Enter a valid postal code (2–12 characters).' })
})
export type Registration = z.infer<typeof registrationSchema>
export const defaultValues: Registration = { firstName: '', middleName: '', lastName: '', nickname: '', dateOfBirth: '', phone: '', email: '', street: '', apartment: '', city: '', state: '', zip: '', country: 'US' }
