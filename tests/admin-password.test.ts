import { test } from 'node:test'
import assert from 'node:assert/strict'
import { passwordIssue } from '../src/admin/password.ts'
test('admin passwords have a minimum length and cannot exceed bcrypt UTF-8 input limits',()=> {
 assert.equal(passwordIssue('a-strong-password-2026'),null)
 assert.equal(passwordIssue('x'.repeat(72)),null)
 assert.equal(passwordIssue('💙'.repeat(12)),null)
 for(const value of ['short','💙'.repeat(6),' '.repeat(12),'x'.repeat(73),'💙'.repeat(19)]) assert.ok(passwordIssue(value))
})
