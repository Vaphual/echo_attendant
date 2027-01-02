import { invitationHandler } from './handler.ts'
Deno.serve(invitationHandler({ env: Deno.env, fetch }))
