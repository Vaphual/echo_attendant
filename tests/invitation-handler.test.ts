import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invitationHandler } from '../supabase/functions/admin-invitations/handler'
const id='13545404-c802-46b9-a540-246f7094bcb4'
const settings:Record<string,string>={APP_BASE_URL:'https://echo.example.com',RESEND_API_KEY:'test-email-secret',INVITE_FROM_EMAIL:'ECHO <no-reply@example.com>',SUPABASE_URL:'https://test.supabase.co',SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_secret_test'})}
const request=()=>new Request('https://test.supabase.co/functions/v1/admin-invitations',{method:'POST',headers:{Origin:'https://echo.example.com','Content-Type':'application/json'},body:JSON.stringify({token:'a'.repeat(64),registrationId:id,promote:true})})
function setup(overrides:Record<string,string>={}, failure='') {
 const calls:{url:string;body:Record<string,unknown>}[]=[]
 const handler=invitationHandler({env:{get:name=>({...settings,...overrides})[name]},fetch:(async(url,options)=> {
  const address=String(url),body=JSON.parse(String(options?.body));calls.push({url:address,body})
  if(address.includes('prepare_invitation')) return failure==='unauthorized'?Response.json({code:'28000'},{status:400}):Response.json({id,role:'admin',email:'fictional@example.com'})
  if(address==='https://api.resend.com/emails') return failure==='delivery'?Response.json({error:'secret provider details'},{status:500}):Response.json({id:'email-id'})
  return new Response(null,{status:204})
 }) as typeof fetch})
 return {handler,calls}
}
test('valid custom admin session prepares promotion and sends a fragment invitation without exposing it to the browser',async()=> {
 const {handler,calls}=setup();const response=await handler(request());const result=await response.json()
 assert.deepEqual(result,{id,role:'admin',sessionRevoked:false,invitationStatus:'sent'})
 assert.equal(response.headers.get('Access-Control-Allow-Origin'),'https://echo.example.com')
 assert.equal(calls.length,3)
 assert.equal(calls[0].body.p_promote,true)
 assert.match(String(calls[1].body.html),/https:\/\/echo.example.com\/admin\/create-password#token=[a-f0-9]{64}/)
 assert.ok(!JSON.stringify(result).includes(String(calls[0].body.p_invitation_token)))
 assert.equal(calls[2].body.p_sent,true)
})
test('provider failure reports the committed admin role and failed email without provider details',async()=> {
 const {handler,calls}=setup({},'delivery');const result=await (await handler(request())).json()
 assert.equal(result.role,'admin');assert.equal(result.invitationStatus,'failed');assert.equal(calls[2].body.p_sent,false)
 assert.ok(!JSON.stringify(result).includes('secret provider details'))
})
test('invalid admin session never sends an email',async()=> {
 const {handler,calls}=setup({},'unauthorized');const response=await handler(request())
 assert.equal(response.status,401);assert.equal(calls.length,1)
})
test('missing provider config does not change the record',async()=> {
 const {handler,calls}=setup({RESEND_API_KEY:''});assert.equal((await handler(request())).status,503);assert.equal(calls.length,0)
})
test('untrusted origins and invalid payloads cannot trigger sending',async()=> {
 const {handler,calls}=setup()
 const badOrigin=new Request(request(),{headers:{Origin:'https://attacker.example'}})
 assert.equal((await handler(badOrigin)).status,403)
 const badBody=new Request('https://test.supabase.co',{method:'POST',body:JSON.stringify({token:'invalid'})})
 assert.equal((await handler(badBody)).status,400);assert.equal(calls.length,0)
})
test('preflight succeeds without an administrator session',async()=> {
 const {handler,calls}=setup()
 const response=await handler(new Request('https://test.supabase.co',{method:'OPTIONS',headers:{Origin:'https://echo.example.com'}}))
 assert.equal(response.status,204);assert.equal(calls.length,0)
})


test('a missing or blank sender gives an actionable setup error before any role change',async()=> {
 for (const sender of ['', '   ']) {
  const {handler,calls}=setup({INVITE_FROM_EMAIL:sender})
  const response=await handler(request())
  assert.equal(response.status,503)
  assert.match((await response.json()).error,/INVITE_FROM_EMAIL is empty/)
  assert.equal(response.headers.get('Access-Control-Allow-Origin'),'https://echo.example.com')
  assert.equal(calls.length,0)
 }
})
test('placeholder and malformed sender values are rejected before promotion',async()=> {
 for (const sender of ['empty','no-reply','ECHO <no-reply>','ECHO <no-reply@example.com>\r\nBcc: other@example.com']) {
  const {handler,calls}=setup({INVITE_FROM_EMAIL:sender})
  const response=await handler(request())
  assert.equal(response.status,503)
  assert.match((await response.json()).error,/INVITE_FROM_EMAIL must be a valid sender/)
  assert.equal(calls.length,0)
 }
})
test('a bare sender email is supported',async()=> {
 const {handler,calls}=setup({INVITE_FROM_EMAIL:'no-reply@example.com'})
 assert.equal((await (await handler(request())).json()).invitationStatus,'sent')
 assert.equal(calls[1].body.from,'no-reply@example.com')
})
