// Called by the order page after the Paystack window closes (or after a redirect).
// Asks Paystack directly whether the payment succeeded, then settles the order once.
// Deploy: supabase functions deploy verify-payment --no-verify-jwt
import { admin, cors, json, paystack, settle } from '../_shared/common.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  let ref = ''
  try { ref = String((await req.json()).reference || '').slice(0, 64) } catch { /* empty */ }
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(ref)) return json({ error: 'Bad reference' }, 400)

  const db = admin()
  const { data: order } = await db.from('orders').select('code, status, email, total, status_times, dispatch_from, dispatch_to, tracking, created_at, paid_at').eq('reference', ref).maybeSingle()
  if (!order) return json({ error: 'Order not found' }, 404)
  // Only expose what the confirmation and tracking pages need (no address or phone)
  const view = (o: any) => ({
    code: o.code, status: o.status, total: o.total, email: String(o.email).replace(/^(.).*(@.*)$/, '$1•••$2'),
    status_times: o.status_times || {}, dispatch_from: o.dispatch_from, dispatch_to: o.dispatch_to, tracking: o.tracking,
    created_at: o.created_at, paid_at: o.paid_at,
  })
  if (order.status !== 'pending' && order.status !== 'failed') return json(view(order))

  try {
    const tx = await paystack('/transaction/verify/' + encodeURIComponent(ref))
    const r = await settle(tx)
    if (r.paid && r.order) return json(view(r.order))
    return json({ ...view(order), status: tx?.status === 'abandoned' || tx?.status === 'ongoing' ? 'pending' : 'unpaid' })
  } catch (e) {
    console.error('verify', e)
    return json(view(order))
  }
})
