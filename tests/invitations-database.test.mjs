import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
const db = new PGlite({ extensions: { pgcrypto } })
await db.exec('create role anon; create role authenticated; create role service_role bypassrls;')
const directory = new URL('../supabase/migrations/', import.meta.url)
for (const name of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(name, directory), 'utf8'))
await db.exec(await readFile(new URL('202701010007_admin_invitations.sql', directory), 'utf8'))
await db.query("update echo_private.admin_credentials set password_hash=extensions.crypt($1,extensions.gen_salt('bf',4)) where username='admin'", ['test-owner-password'])
const asRole = async (role, operation) => { await db.exec(`set role ${role}`); try { return await operation() } finally { await db.exec('reset role') } }
const login = async (username='admin', password='test-owner-password') => (await asRole('anon',()=>db.query('select public.echo_admin_login($1,$2) as result',[username,password]))).rows[0].result
const owner = await login()
const valid = { firstName:'Alex', middleName:'', lastName:'Morgan', nickname:'Lex', dateOfBirth:'04/12/1995', phone:'(312) 555-0199', street:'123 Test Street', apartment:'', city:'Chicago', state:'IL', zip:'60601', country:'US' }
const create = async () => { const id=crypto.randomUUID(); await asRole('anon',()=>db.query('select public.submit_registration($1::jsonb,$2::uuid)',[JSON.stringify({...valid,email:`${id}@example.com`}),id])); return id }
const prepare = async (id, token, promote=true, session=owner.token) => (await asRole('service_role',()=>db.query('select public.echo_admin_prepare_invitation($1,$2::uuid,$3,$4) as result',[session,id,token,promote]))).rows[0].result
const accept = async (token,password='new-admin-password-2027') => (await asRole('anon',()=>db.query('select public.echo_admin_accept_invitation($1,$2) as result',[token,password]))).rows[0].result
const token = () => crypto.randomUUID().replaceAll('-','') + crypto.randomUUID().replaceAll('-','')
const age = async id => db.query("update echo_private.admin_invitations set created_at=clock_timestamp()-interval '2 minutes' where registration_id=$1",[id])
after(()=>db.close())

test('email preparation requires both a server credential and a valid admin session',async()=> {
 const id=await create()
 await asRole('anon',async()=> {
  await assert.rejects(db.query('select * from echo_private.admin_invitations'),/permission denied/)
  await assert.rejects(db.query('select public.echo_admin_prepare_invitation($1,$2::uuid,$3,true)',[owner.token,id,token()]),/permission denied/)
  await assert.rejects(db.query('select public.echo_admin_mark_invitation($1,true)',[token()]),/permission denied/)
  await assert.rejects(db.query("select public.echo_admin_set_role($1,$2::uuid,'admin')",[owner.token,id]),/invitation service/)
 })
 await assert.rejects(prepare(id,token(),true,'f'.repeat(64)),/session expired/)
 assert.equal((await db.query('select role from public.registrations where id=$1',[id])).rows[0].role,'member')
})
test('promotion prepares a hashed, expiring invitation; claim enables email login and is single-use',async()=> {
 const id=await create(), secret=token()
 const result=await prepare(id,secret)
 assert.equal(result.role,'admin')
 const stored=(await db.query('select * from echo_private.admin_invitations where registration_id=$1',[id])).rows[0]
 assert.notEqual(stored.token_hash,secret)
 assert.ok(new Date(stored.expires_at).getTime()-Date.now()>23*60*60*1000)
 assert.equal((await login(result.email,'new-admin-password-2027')).ok,false)
 await assert.rejects(accept(secret,'short'),/Use at least/)
 assert.deepEqual(await accept(secret),{ok:true,username:result.email})
 assert.equal((await login(result.email,'new-admin-password-2027')).ok,true)
 assert.equal((await accept(secret,'another-new-password')).ok,false)
})
test('expired, malformed, and unknown invitations cannot create a password',async()=> {
 const id=await create(), secret=token()
 await prepare(id,secret)
 await db.query("update echo_private.admin_invitations set expires_at=clock_timestamp()-interval '1 second' where registration_id=$1",[id])
 for (const invalid of [secret,token(),'wrong',null]) assert.equal((await accept(invalid)).ok,false)
 assert.equal((await db.query('select count(*)::integer as count from echo_private.admin_credentials where registration_id=$1',[id])).rows[0].count,0)
})
test('resend is throttled, replaces old links, and delivery failure does not undo the saved role',async()=> {
 const id=await create(), first=token(), second=token()
 await prepare(id,first)
 await assert.rejects(prepare(id,second,false),/Wait one minute/)
 await asRole('service_role',()=>db.query('select public.echo_admin_mark_invitation($1,false)',[first]))
 assert.equal((await db.query('select role from public.registrations where id=$1',[id])).rows[0].role,'admin')
 await age(id); await prepare(id,second,false)
 assert.equal((await accept(first)).ok,false)
 assert.equal((await accept(second)).ok,true)
})
test('demotion invalidates invitations even if the record is later promoted again',async()=> {
 const id=await create(), first=token(), second=token()
 await prepare(id,first)
 await asRole('anon',()=>db.query("select public.echo_admin_set_role($1,$2::uuid,'member')",[owner.token,id]))
 assert.equal((await accept(first)).ok,false)
 await prepare(id,second)
 assert.equal((await accept(first)).ok,false)
 assert.equal((await accept(second)).ok,true)
})
test('email changes and manual password resets invalidate outstanding links',async()=> {
 const id=await create(), first=token()
 await prepare(id,first)
 await db.query("update public.registrations set email='changed@example.com' where id=$1",[id])
 assert.equal((await accept(first)).ok,false)
 await age(id)
 const second=token(); await prepare(id,second,false)
 await asRole('anon',()=>db.query('select public.echo_admin_set_password($1,$2::uuid,$3)',[owner.token,id,'manual-admin-password']))
 assert.equal((await accept(second)).ok,false)
})
test('claiming a password reset invitation revokes previous sessions',async()=> {
 const id=await create(), first=token()
 const result=await prepare(id,first); await accept(first)
 const user=await login(result.email,'new-admin-password-2027')
 await age(id); const second=token(); await prepare(id,second,false)
 await accept(second,'replacement-admin-password')
 await asRole('anon',()=>assert.rejects(db.query('select public.echo_admin_registrations($1)',[user.token]),/session expired/))
 assert.equal((await login(result.email,'new-admin-password-2027')).ok,false)
 assert.equal((await login(result.email,'replacement-admin-password')).ok,true)
})
