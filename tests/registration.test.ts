import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultValues, formatPhone, parseDob, registrationSchema } from '../src/lib/registration.ts'
const valid = { ...defaultValues, firstName: 'Alex', lastName: 'Morgan', nickname: 'Lex', dateOfBirth: '04/12/1995', phone: '(312) 555-0199', email: 'alex@example.com', street: '123 Test Street', city: 'Chicago', state: 'IL', zip: '60601' }
test('accepts a complete registration and optional empty fields', () => { assert.equal(registrationSchema.safeParse(valid).success, true) })
test('rejects missing required fields', () => { assert.equal(registrationSchema.safeParse(defaultValues).success, false) })
test('rejects invalid email, phone, ZIP, impossible dates and future DOB', () => {
  for (const change of [{ nickname: '' }, { nickname: '   ' }, { nickname: 'x'.repeat(151) }, { email: 'invalid' }, { phone: '(312) 555' }, { zip: '1234' }, { dateOfBirth: '02/30/2000' }, { dateOfBirth: '01/01/2999' }]) assert.equal(registrationSchema.safeParse({ ...valid, ...change }).success, false)
})
test('handles leap years and rejects rollover dates', () => { assert.ok(parseDob('02/29/2000')); assert.equal(parseDob('02/29/2001'), undefined); assert.equal(parseDob('13/01/2000'), undefined) })
test('formats and limits US phone numbers', () => { assert.equal(formatPhone('3125550199'), '(312) 555-0199'); assert.equal(formatPhone('312555019955'), '(312) 555-0199'); assert.equal(formatPhone(''), '') })
test('accepts ZIP+4 and international postal codes', () => { assert.equal(registrationSchema.safeParse({ ...valid, zip: '60601-1234' }).success, true); assert.equal(registrationSchema.safeParse({ ...valid, country: 'CA', state: 'Ontario', zip: 'M5V 2T6' }).success, true) })
