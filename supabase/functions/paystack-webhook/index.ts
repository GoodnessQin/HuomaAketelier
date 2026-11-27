// Paystack calls this URL for every payment event. It is the source of truth:
// even if the customer closes their browser, the order is still marked paid here.
// Paystack dashboard > Settings > API Keys & Webhooks > Webhook URL:
//   https://YOUR-PROJECT.supabase.co/functions/v1/paystack-webhook
// Deploy: supabase functions deploy paystack-webhook --no-verify-jwt
import { settle } from '../_shared/common.ts'

async function hmac512(secret: string, body: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok')
  const raw = await req.text()
  const expected = await hmac512(Deno.env.get('PAYSTACK_SECRET_KEY') || '', raw)
  if (req.headers.get('x-paystack-signature') !== expected) return new Response('invalid signature', { status: 401 })

  let evt: any
  try { evt = JSON.parse(raw) } catch { return new Response('bad json', { status: 400 }) }
  if (evt.event === 'charge.success') {
    const r = await settle(evt.data)
    if (r.error) return new Response('retry', { status: 500 }) // Paystack retries failed webhooks
  }
  return new Response('ok')
})
