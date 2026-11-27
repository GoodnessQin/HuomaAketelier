// Admin-only: change an order's status / tracking and (optionally) email the customer.
// Deploy: supabase functions deploy order-update --no-verify-jwt   (the function checks the admin itself)
import { admin, cors, esc, frame, itemsTable, json, sendEmail, site, STATUS_COPY } from '../_shared/common.ts'

const STATUSES = ['pending', 'paid', 'confirmed', 'in_production', 'ready', 'shipped', 'delivered', 'cancelled', 'refunded', 'failed']

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const db = admin()
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  const { data: u } = await db.auth.getUser(token)
  const email = u?.user?.email
  if (!email) return json({ error: 'Sign in again.' }, 401)
  const { data: isAdmin } = await db.from('admins').select('email').ilike('email', email).maybeSingle()
  if (!isAdmin) return json({ error: 'Not allowed.' }, 403)

  let b: any
  try { b = await req.json() } catch { return json({ error: 'Bad request' }, 400) }
  const patch: Record<string, unknown> = {}
  if (b.status !== undefined) { if (!STATUSES.includes(b.status)) return json({ error: 'Unknown status' }, 400); patch.status = b.status }
  if (b.tracking !== undefined) patch.tracking = String(b.tracking).slice(0, 300)
  if (b.admin_note !== undefined) patch.admin_note = String(b.admin_note).slice(0, 2000)
  const day = (v: unknown) => (v && /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : null)
  if (b.dispatch_from !== undefined) patch.dispatch_from = day(b.dispatch_from)
  if (b.dispatch_to !== undefined) patch.dispatch_to = day(b.dispatch_to)
  const { data: o, error } = await db.from('orders').update(patch).eq('id', b.order_id).select('*, order_items(*)').single()
  if (error) return json({ error: error.message }, 400)

  let notified = false
  if (b.notify && STATUS_COPY[o.status]) {
    const [title, text] = STATUS_COPY[o.status]
    const html = frame(`
<tr><td align="center" style="font-family:Arial,Helvetica,sans-serif;font-size:12px;padding-bottom:10px">Order ${esc(o.code)}</td></tr>
<tr><td align="center" style="font-size:32px;line-height:1.15;font-weight:bold;text-transform:uppercase;padding-bottom:20px">${esc(title)}</td></tr>
<tr><td align="center" style="font-size:15px;line-height:1.7;padding:0 12px 24px">${esc(text)}${o.tracking ? `<br><br><b>Tracking:</b> ${esc(o.tracking)}` : ''}</td></tr>
<tr><td>${itemsTable(o.order_items || [])}</td></tr>`, { label: 'Track your order', href: `${site()}/track/${o.reference}` })
    notified = await sendEmail({ to: [o.email], subject: `${title} · ${o.code}`, html, reply_to: Deno.env.get('STUDIO_EMAIL') || undefined })
  }
  return json({ ok: true, notified })
})
