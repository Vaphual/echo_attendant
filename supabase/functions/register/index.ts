import { registrationHandler } from './handler.ts'
Deno.serve(registrationHandler({ env: Deno.env, fetch }))
