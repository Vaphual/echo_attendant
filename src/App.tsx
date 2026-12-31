import { useRef, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowRight, ArrowUpRight, Check, CheckCheck, CircleHelp, Globe2, House, Info, LoaderCircle, Mail, MapPin, Phone, RotateCcw, ShieldCheck, Sparkles, UserRound, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Combobox } from '@/components/ui/combobox'
import { Field } from '@/components/field'
import { DatePicker } from '@/components/date-picker'
import { submitRegistration, SubmissionError } from '@/lib/submission'
import { countries, usStates, canadianProvinces } from '@/lib/locations'
import { defaultValues, formatPhone, registrationSchema, type Registration } from '@/lib/registration'

function App() {
  const form = useForm<Registration>({ resolver: zodResolver(registrationSchema), defaultValues, mode: 'onTouched' })
  const { register, control, formState: { errors, isSubmitting }, handleSubmit, reset, setValue } = form
  const [clearOpen, setClearOpen] = useState(false)
  const [success, setSuccess] = useState(false)
  const [registeredName, setRegisteredName] = useState('')
  const [year] = useState(() => new Date().getFullYear())
  const [submitError, setSubmitError] = useState('')
  const [notice, setNotice] = useState('')
  const busy = useRef(false)
  const requestId = useRef<string | null>(null)
  const country = useWatch({ control, name: 'country' })
  const submit = async (data: Registration) => {
    if (busy.current) return
    busy.current = true
    setSubmitError('')
    setNotice('')
    requestId.current ??= crypto.randomUUID()
    try {
      await submitRegistration(data, requestId.current)
      setRegisteredName(data.firstName)
      setSuccess(true)
    } catch (error) {
      setSubmitError(error instanceof SubmissionError ? error.message : 'Your registration could not be saved. Please try again shortly. Your information is still here.')
    } finally { busy.current = false }
  }
  const clear = () => { reset(defaultValues); setSubmitError(''); setSuccess(false); requestId.current = null; setNotice('All fields have been cleared.'); setClearOpen(false) }
  const inputProps = (name: keyof Registration) => ({ id: name, ...register(name), 'aria-invalid': !!errors[name], 'aria-required': !['middleName', 'apartment'].includes(name), 'aria-describedby': errors[name] ? `${name}-error` : undefined })

  return <div className="app-shell">
    <header className="site-header"><a className="brand" href="/" aria-label="ECHO home"><img className="brand-logo" src="/echo-logo.jpg" alt="ECHO" width="2048" height="2048" /><span className="brand-label">REGISTRATION</span></a>
      <div className="header-right"><span className="header-caption">A place to belong. A place to begin.</span><Dialog><DialogTrigger asChild><button className="help-button" aria-label="Registration help"><CircleHelp size={19} /></button></DialogTrigger><DialogContent><div className="modal-icon"><CircleHelp /></div><DialogTitle className="modal-title">A little help getting started</DialogTitle><DialogDescription className="modal-description">Complete the required fields marked with an asterisk. Use a 10-digit US contact number and choose your country before entering your address. Your date of birth can be typed or selected from the calendar.</DialogDescription><p className="modal-note">Review your details before submitting. You can clear the form and start again at any time.</p><DialogClose asChild><Button className="w-full mt-6">Got it</Button></DialogClose></DialogContent></Dialog></div>
    </header>

    <main className="main-content">
      <div className="page-intro"><div className="eyebrow"><span /> WELCOME TO ECHO</div><h1>You belong here.</h1><p>Every connection starts with a hello. Let’s get to know you.</p></div>
      <div className="registration-layout">
        <div className="form-topline"><div><span className="step-dot"><Check size={12} /></span> Registration <span className="breadcrumb-slash">/</span><span className="active-breadcrumb">Personal information</span></div><span className="time-estimate">About 2 minutes</span></div>
        <article className="form-card">
          {success ? <section className="success-panel" aria-live="polite"><div className="success-check"><svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24" /><path d="m15 26 8 8 15-16" /></svg></div><span className="eyebrow">YOU’RE ALL SET</span><h2>Registration complete.</h2><p>Thank you, {registeredName}. Your information has been saved successfully.</p><div className="success-detail"><CheckCheck size={18} /><span>Your registration has been saved</span></div><Button onClick={clear}>Register another person <ArrowRight /></Button></section> : <>
          <div className="card-heading"><div className="heading-icon"><UserRound size={23} strokeWidth={1.6} /></div><h2>Personal Information</h2><p>Please fill in your information below.</p><span className="required-note"><span className="required">*</span> indicates a required field</span></div>
          <form onSubmit={event => { void handleSubmit(submit)(event) }} noValidate>
            <fieldset disabled={isSubmitting}>
              <section className="form-section"><div className="section-heading"><span className="section-icon"><UserRound size={17} /></span><h3>Personal Details</h3><span className="section-number">01</span></div>
                <div className="field-grid grid-three">
                  <Field id="firstName" label="First Name" error={errors.firstName?.message}><Input {...inputProps('firstName')} placeholder="e.g. Alex" autoComplete="given-name" maxLength={150} /></Field>
                  <Field id="middleName" label="Middle Name" optional error={errors.middleName?.message}><Input {...inputProps('middleName')} placeholder="Middle name" autoComplete="additional-name" maxLength={150} /></Field>
                  <Field id="lastName" label="Last Name" error={errors.lastName?.message}><Input {...inputProps('lastName')} placeholder="e.g. Morgan" autoComplete="family-name" maxLength={150} /></Field>
                </div>
                <div className="field-grid grid-three dob-row">
                  <Field id="nickname" label="Nickname" error={errors.nickname?.message}><Input {...inputProps('nickname')} placeholder="What should we call you?" autoComplete="nickname" maxLength={150} /></Field>
                  <Field id="dateOfBirth" label="Date of Birth" error={errors.dateOfBirth?.message}><Controller control={control} name="dateOfBirth" render={({ field }) => <DatePicker {...field} invalid={!!errors.dateOfBirth} />} /></Field>
                </div>
              </section>
              <section className="form-section"><div className="section-heading"><span className="section-icon"><Phone size={16} /></span><h3>Contact Information</h3><span className="section-number">02</span></div>
                <div className="field-grid grid-two">
                  <Field id="phone" label="Contact Number" error={errors.phone?.message}><div className="input-with-icon"><Phone className="leading-icon" size={16} /><Controller control={control} name="phone" render={({ field }) => <Input {...field} id="phone" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="(123) 456-7890" onChange={e => field.onChange(formatPhone(e.target.value))} aria-required="true" aria-invalid={!!errors.phone} aria-describedby={errors.phone ? 'phone-error' : 'phone-hint'} />} /></div><p id="phone-hint" className="input-hint">US phone number, including area code</p></Field>
                  <Field id="email" label="Email Address" error={errors.email?.message}><div className="input-with-icon"><Mail className="leading-icon" size={17} /><Input {...inputProps('email')} type="email" placeholder="you@example.com" autoComplete="email" maxLength={254} /></div></Field>
                </div>
              </section>
              <section className="form-section address-section"><div className="section-heading"><span className="section-icon"><House size={17} /></span><h3>Residential Address</h3><span className="section-number">03</span></div>
                <div className="field-grid grid-one">
                  <Field id="street" label="Street Address" error={errors.street?.message}><div className="input-with-icon"><MapPin className="leading-icon" size={17} /><Input {...inputProps('street')} placeholder="123 Main Street" autoComplete="address-line1" maxLength={150} /></div></Field>
                  <Field id="apartment" label="Apartment / Unit" optional error={errors.apartment?.message}><Input {...inputProps('apartment')} placeholder="Apartment, suite, unit, etc." autoComplete="address-line2" maxLength={150} /></Field>
                </div>
                <div className="field-grid address-grid">
                  <Field id="city" label="City" error={errors.city?.message}><Input {...inputProps('city')} placeholder="Enter your city" autoComplete="address-level2" maxLength={150} /></Field>
                  <Field id="state" label={country === 'US' ? 'State' : 'State / Region'} error={errors.state?.message}><Controller name="state" control={control} render={({ field }) => <Combobox {...field} id="state" placeholder="Select state" options={country === 'US' ? usStates : country === 'CA' ? canadianProvinces : [{ value: 'Not applicable', label: 'Not applicable' }]} allowCustom={!['US', 'CA'].includes(country)} invalid={!!errors.state} describedBy={errors.state ? 'state-error' : undefined} />} /></Field>
                  <Field id="zip" label={country === 'US' ? 'ZIP Code' : 'Postal Code'} error={errors.zip?.message}><Input {...inputProps('zip')} placeholder={country === 'US' ? '12345' : 'Postal code'} autoComplete="postal-code" maxLength={12} /></Field>
                </div>
                <div className="field-grid grid-two country-row"><Field id="country" label="Country" error={errors.country?.message}><div className="country-select"><Globe2 className="leading-icon" size={17} /><Controller control={control} name="country" render={({ field }) => <Combobox {...field} onChange={value => { field.onChange(value); setValue('state', '', { shouldValidate: false }); setValue('zip', '', { shouldValidate: false }) }} id="country" placeholder="Select country" options={countries} invalid={!!errors.country} describedBy={errors.country ? 'country-error' : undefined} />} /></div></Field></div>
              </section>
            </fieldset>
            <div className="form-bottom"><div className="privacy-note"><ShieldCheck size={18} /><p>Your information is used for registration.<br /><span>Access to saved registration records is restricted.</span></p></div>
              {submitError && <div className="submit-error" role="alert"><Info size={18} /><p>{submitError}</p><button type="button" onClick={() => setSubmitError('')} aria-label="Dismiss error"><X size={16} /></button></div>}
              <div className="form-actions"><Dialog open={clearOpen} onOpenChange={setClearOpen}><DialogTrigger asChild><Button type="button" variant="ghost" disabled={isSubmitting}><RotateCcw size={15} />Clear Form</Button></DialogTrigger><DialogContent><div className="modal-icon"><RotateCcw size={23} /></div><DialogTitle className="modal-title">Start with a clean slate?</DialogTitle><DialogDescription className="modal-description">This will clear all the information you’ve entered. You can’t undo this action.</DialogDescription><div className="modal-actions"><DialogClose asChild><Button variant="outline" type="button">Keep editing</Button></DialogClose><Button variant="destructive" type="button" onClick={clear}>Yes, clear form</Button></div></DialogContent></Dialog><Button type="submit" disabled={isSubmitting} className="submit-button">{isSubmitting ? <><LoaderCircle className="animate-spin" />Submitting…</> : <>Submit Registration<ArrowRight size={17} /></>}</Button></div>
            </div>
          </form></>}
        </article>
        <div className="under-card"><span><ShieldCheck size={14} /> Thoughtfully simple. Carefully designed.</span><Dialog><DialogTrigger asChild><button>About registration <ArrowUpRight size={13} /></button></DialogTrigger><DialogContent><div className="modal-icon"><Info /></div><DialogTitle className="modal-title">Built for a great first impression.</DialogTitle><DialogDescription className="modal-description">ECHO collects these details to process your registration. Your information is stored in our registration database. Contact the ECHO team if you need to update your details.</DialogDescription><p className="modal-note">Only the ECHO team can access saved registrations. This form allows you to submit your information; it does not provide access to existing records.</p><DialogClose asChild><Button className="w-full mt-6">Understood</Button></DialogClose></DialogContent></Dialog></div>
      </div>
      <p className="clear-announcement" role="status">{notice}</p>
    </main>
    <footer className="site-footer"><span>© {year} ECHO. All rights reserved.</span><span className="footer-made"><Sparkles size={13} /> Good things start with connection.</span><span className="development-badge"><span /> ECHO REGISTRATION</span></footer>
  </div>
}
export default App
