import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
const db = new PGlite({ extensions: { pgcrypto } })
await db.exec('create role anon; create role authenticated; create role service_role bypassrls;')
await db.exec(await readFile(new URL('../supabase/migrations/202612310001_create_echo_registrations.sql', import.meta.url), 'utf8'))
await db.exec(await readFile(new URL('../supabase/migrations/202612310002_add_registration_nickname.sql', import.meta.url), 'utf8'))
await db.exec(await readFile(new URL('../supabase/migrations/202612310003_require_registration_nickname.sql', import.meta.url), 'utf8'))
const migration = await readFile(new URL('../supabase/migrations/202612310004_admin_dashboard.sql', import.meta.url), 'utf8')
await db.exec(migration)
await db.exec(migration)
// Exercise credentials with a test-only password, independent of the real admin seed.
await db.query("update echo_private.admin_credentials set password_hash = extensions.crypt($1, extensions.gen_salt('bf', 4))", ['test-only-password'])
const valid = { firstName:'Alex', middleName:'', lastName:'Morgan', nickname:'Lex', dateOfBirth:'04/12/1995', phone:'(312) 555-0199', email:'fictional@example.com', street:'123 Test Street', apartment:'', city:'Chicago', state:'IL', zip:'60601', country:'US' }
for (let i=0;i<27;i++) await db.query('select public.submit_registration($1::jsonb,$2::uuid)', [JSON.stringify({ ...valid, firstName: i === 0 ? 'UniqueName' : 'Alex' }), crypto.randomUUID()])
const rolesMigration = await readFile(new URL('../supabase/migrations/202612310005_user_roles.sql', import.meta.url), 'utf8')
await db.exec(rolesMigration)
await db.exec(rolesMigration)
const passwordMigration = await readFile(new URL('../supabase/migrations/202612310006_admin_member_passwords.sql', import.meta.url), 'utf8')
await db.exec(passwordMigration)
await db.exec(passwordMigration)
const login = async (username='admin', password='test-only-password') => (await db.query('select public.echo_admin_login($1,$2) as result',[username,password])).rows[0].result
const list = async (token, search='', page=1) => (await db.query('select public.echo_admin_registrations($1,$2,$3) as result',[token,search,page])).rows[0].result
const asAnon = async operation => { await db.exec('set role anon'); try { return await operation() } finally { await db.exec('reset role') } }
after(async()=>db.close())

test('anonymous callers cannot read credentials, sessions, registrations, or bypass login', async()=> {
 await asAnon(async()=> {
  for(const relation of ['echo_private.admin_credentials','echo_private.admin_sessions','public.registrations']) await assert.rejects(db.query(`select * from ${relation}`), /permission denied/i)
  await assert.rejects(list(null), /login required/)
  await assert.rejects(list('a'.repeat(64)), /session expired/)
  assert.equal((await login('admin','wrong')).ok,false)
  assert.equal((await login('someone-else','test-only-password')).ok,false)
 })
})
test('valid server-side login authorizes paginated search and summary counts', async()=> {
 await asAnon(async()=> {
  const session=await login()
  assert.equal(session.ok,true)
  assert.match(session.token,/^[a-f0-9]{64}$/)
  const first=await list(session.token)
  assert.equal(first.records.length,25)
  assert.equal(first.total,27)
  assert.equal(first.totalAll,27)
  assert.equal(first.today,27)
  assert.equal((await list(session.token,'',2)).records.length,2)
  const found=await list(session.token,'UniqueName')
  assert.equal(found.total,1)
  assert.equal(found.records[0].nickname,'Lex')
 })
})
test('failed attempts persist and lock out further logins until the timer expires', async()=> {
 await db.exec('update echo_private.admin_credentials set failed_attempts=0, blocked_until=null')
 await asAnon(async()=> {
  for(let i=0;i<5;i++) assert.equal((await login('admin','wrong')).ok,false)
  assert.equal((await login()).error,'locked')
 })
 const attempts=await db.query('select failed_attempts from echo_private.admin_credentials')
 assert.equal(attempts.rows[0].failed_attempts,5)
 await db.exec("update echo_private.admin_credentials set blocked_until=now()-interval '1 minute'")
 await asAnon(async()=>assert.equal((await login()).ok,true))
})
test('logout revokes authorization and expired sessions cannot read records', async()=> {
 const session=await asAnon(()=>login())
 const stored=await db.query('select token_hash from echo_private.admin_sessions')
 assert.equal(stored.rows.some(row=>row.token_hash===session.token),false)
 await asAnon(async()=> {
  await db.query('select public.echo_admin_logout($1)',[session.token])
  await assert.rejects(list(session.token),/session expired/)
 })
 const expiring=await asAnon(()=>login())
 await db.exec("update echo_private.admin_sessions set expires_at=now()-interval '1 second'")
 await asAnon(async()=>assert.rejects(list(expiring.token),/session expired/))
})

test('registrations default to member and the public intake rejects role injection', async()=> {
 const prior=await db.query("select count(*)::integer as count from public.registrations where role='member'")
 assert.equal(prior.rows[0].count,27)
 const id=crypto.randomUUID()
 await asAnon(async()=> {
  await db.query('select public.submit_registration($1::jsonb,$2::uuid)',[JSON.stringify(valid),id])
  for(const role of ['admin','member']) await assert.rejects(db.query('select public.submit_registration($1::jsonb,$2::uuid)',[JSON.stringify({...valid,role}),crypto.randomUUID()]),/Invalid registration fields/)
  await assert.rejects(db.query("update public.registrations set role='admin' where id=$1",[id]),/permission denied/)
 })
 assert.equal((await db.query('select role from public.registrations where id=$1',[id])).rows[0].role,'member')
})
test('only a valid admin session can promote or demote records, with an audit entry', async()=> {
 const session=await asAnon(()=>login())
 const id=(await db.query('select id from public.registrations order by created_at desc,id desc limit 1')).rows[0].id
 const change=(token,role)=>db.query('select public.echo_admin_set_role($1,$2::uuid,$3) as result',[token,id,role])
 await asAnon(async()=> {
  await assert.rejects(change(null,'admin'),/login required/)
  await assert.rejects(change('f'.repeat(64),'admin'),/session expired/)
  await assert.rejects(change(session.token,'owner'),/Role must be/)
  assert.deepEqual((await change(session.token,'admin')).rows[0].result,{id,role:'admin',sessionRevoked:false})
  assert.equal((await list(session.token)).records.find(row=>row.id===id)?.role,'admin')
  assert.deepEqual((await change(session.token,'member')).rows[0].result,{id,role:'member',sessionRevoked:false})
  await assert.rejects(db.query('select * from echo_private.role_changes'),/permission denied/)
 })
 const changes=await db.query('select previous_role,new_role,changed_by from echo_private.role_changes where registration_id=$1 order by id',[id])
 assert.deepEqual(changes.rows,[{previous_role:'member',new_role:'admin',changed_by:'admin'},{previous_role:'admin',new_role:'member',changed_by:'admin'}])
})
test('submission retries preserve admin-assigned roles, including after setup repair', async()=> {
 const session=await asAnon(()=>login())
 const id=crypto.randomUUID()
 await asAnon(async()=> {
  await db.query('select public.submit_registration($1::jsonb,$2::uuid)',[JSON.stringify(valid),id])
  await db.query("select public.echo_admin_set_role($1,$2::uuid,'admin')",[session.token,id])
  await db.query('select public.submit_registration($1::jsonb,$2::uuid)',[JSON.stringify(valid),id])
 })
 await db.exec(await readFile(new URL('../supabase/repair_registration_setup.sql',import.meta.url),'utf8'))
 await asAnon(()=>db.query('select public.submit_registration($1::jsonb,$2::uuid)',[JSON.stringify(valid),id]))
 assert.equal((await db.query('select role from public.registrations where id=$1',[id])).rows[0].role,'admin')
})
test('member credentials and revoked or expired sessions cannot change roles', async()=> {
 const session=await asAnon(()=>login())
 const id=(await db.query('select id from public.registrations limit 1')).rows[0].id
 await db.exec("update echo_private.admin_credentials set role='member' where username='admin'")
 try {
  await asAnon(async()=> {
   assert.equal((await login()).ok,false)
   await assert.rejects(list(session.token),/session expired/)
   await assert.rejects(db.query("select public.echo_admin_set_role($1,$2::uuid,'admin')",[session.token,id]),/session expired/)
  })
 } finally { await db.exec("update echo_private.admin_credentials set role='admin',failed_attempts=0,blocked_until=null where username='admin'") }
 await asAnon(async()=> {
  await db.query('select public.echo_admin_logout($1)',[session.token])
  await assert.rejects(db.query("select public.echo_admin_set_role($1,$2::uuid,'admin')",[session.token,id]),/session expired/)
 })
 const expired=await asAnon(()=>login())
 await db.exec("update echo_private.admin_sessions set expires_at=now()-interval '1 second'")
 await asAnon(()=>assert.rejects(db.query("select public.echo_admin_set_role($1,$2::uuid,'admin')",[expired.token,id]),/session expired/))
})

const createRegistration = async email => {
 const id=crypto.randomUUID()
 await asAnon(()=>db.query('select public.submit_registration($1::jsonb,$2::uuid)',[JSON.stringify({...valid,email}),id]))
 return id
}
const changeRole = (session,id,role) => asAnon(()=>db.query('select public.echo_admin_set_role($1,$2::uuid,$3) as result',[session.token,id,role]))
const setPassword = (session,id,password) => asAnon(()=>db.query('select public.echo_admin_set_password($1,$2::uuid,$3) as result',[session.token,id,password]))
const newPassword='strong-test-password-2026'

test('promoted records require a password and can sign in by case-insensitive email after setup', async()=> {
 const owner=await asAnon(()=>login())
 const id=await createRegistration('new-admin@example.com')
 await assert.rejects(setPassword(owner,id,newPassword),/Promote this record/)
 await changeRole(owner,id,'admin')
 assert.equal((await asAnon(()=>login('new-admin@example.com',newPassword))).ok,false)
 await asAnon(async()=> {
  await assert.rejects(db.query('select public.echo_admin_set_password($1,$2::uuid,$3)',[null,id,newPassword]),/login required/)
  await assert.rejects(db.query('select public.echo_admin_set_password($1,$2::uuid,$3)',['e'.repeat(64),id,newPassword]),/session expired/)
 })
 for(const weak of ['short',' '.repeat(12),'x'.repeat(73),'💙'.repeat(19)]) await assert.rejects(setPassword(owner,id,weak),/Use at least/)
 const created=(await setPassword(owner,id,newPassword)).rows[0].result
 assert.deepEqual(created,{id,username:'new-admin@example.com',sessionRevoked:false})
 const user=await asAnon(()=>login(' NEW-ADMIN@EXAMPLE.COM ',newPassword))
 assert.equal(user.ok,true)
 assert.ok((await asAnon(()=>list(user.token))).records.length)
 const stored=await db.query('select password_hash from echo_private.admin_credentials where registration_id=$1',[id])
 assert.notEqual(stored.rows[0].password_hash,newPassword)
})
test('password reset revokes old sessions and accepts only the new password', async()=> {
 const owner=await asAnon(()=>login())
 const id=await createRegistration('reset-admin@example.com')
 await changeRole(owner,id,'admin')
 await setPassword(owner,id,newPassword)
 const user=await asAnon(()=>login('reset-admin@example.com',newPassword))
 const replacement='replacement-password-2026'
 await setPassword(owner,id,replacement)
 await assert.rejects(asAnon(()=>list(user.token)),/session expired/)
 assert.equal((await asAnon(()=>login('reset-admin@example.com',newPassword))).ok,false)
 assert.equal((await asAnon(()=>login('reset-admin@example.com',replacement))).ok,true)
})
test('demotion blocks email login and existing sessions; promotion re-enables password login', async()=> {
 const owner=await asAnon(()=>login())
 const id=await createRegistration('demote-admin@example.com')
 await changeRole(owner,id,'admin'); await setPassword(owner,id,newPassword)
 const user=await asAnon(()=>login('demote-admin@example.com',newPassword))
 await changeRole(owner,id,'member')
 assert.equal((await asAnon(()=>login('demote-admin@example.com',newPassword))).ok,false)
 await assert.rejects(asAnon(()=>list(user.token)),/session expired/)
 await assert.rejects(setPassword(user,id,newPassword),/session expired/)
 await changeRole(owner,id,'admin')
 await assert.rejects(asAnon(()=>list(user.token)),/session expired/)
 assert.equal((await asAnon(()=>login('demote-admin@example.com',newPassword))).ok,true)
})
test('duplicate registration emails cannot overwrite another administrator login', async()=> {
 const owner=await asAnon(()=>login())
 const first=await createRegistration('duplicate-admin@example.com')
 const second=await createRegistration('DUPLICATE-admin@example.com')
 await changeRole(owner,first,'admin'); await changeRole(owner,second,'admin')
 await setPassword(owner,first,newPassword)
 await assert.rejects(setPassword(owner,second,'other-test-password-2026'),/already uses this email/)
 assert.equal((await asAnon(()=>login('duplicate-admin@example.com',newPassword))).ok,true)
})
test('self-service password reset and self-demotion report that the current session was revoked', async()=> {
 const owner=await asAnon(()=>login())
 const id=await createRegistration('self-admin@example.com')
 await changeRole(owner,id,'admin'); await setPassword(owner,id,newPassword)
 const user=await asAnon(()=>login('self-admin@example.com',newPassword))
 assert.equal((await setPassword(user,id,'self-replacement-password')).rows[0].result.sessionRevoked,true)
 await assert.rejects(asAnon(()=>list(user.token)),/session expired/)
 const signedIn=await asAnon(()=>login('self-admin@example.com','self-replacement-password'))
 assert.equal((await changeRole(signedIn,id,'member')).rows[0].result.sessionRevoked,true)
 await assert.rejects(asAnon(()=>list(signedIn.token)),/session expired/)
 assert.equal((await asAnon(()=>login())).ok,true)
})

test('old credential versions cannot authorize a session that arrives after password reset cleanup', async()=> {
 const owner=await asAnon(()=>login())
 const id=await createRegistration('version-admin@example.com')
 await changeRole(owner,id,'admin'); await setPassword(owner,id,newPassword)
 const user=await asAnon(()=>login('version-admin@example.com',newPassword))
 const old=(await db.query("select * from echo_private.admin_sessions where username='version-admin@example.com'")).rows[0]
 await setPassword(owner,id,'version-replacement-password')
 // Simulate an already-running login inserting an older session after reset cleanup.
 await db.query('insert into echo_private.admin_sessions(token_hash,username,expires_at,credential_version) values($1,$2,$3,$4)',[old.token_hash,old.username,old.expires_at,old.credential_version])
 await assert.rejects(asAnon(()=>list(user.token)),/session expired/)
 assert.equal((await asAnon(()=>login('version-admin@example.com','version-replacement-password'))).ok,true)
})
