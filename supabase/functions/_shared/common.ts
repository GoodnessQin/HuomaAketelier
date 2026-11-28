// Shared helpers for the store's Edge Functions.
// Secrets (Supabase > Edge Functions > Secrets), never in Vercel or .env:
//   PAYSTACK_SECRET_KEY, RESEND_API_KEY, FROM_EMAIL, STUDIO_EMAIL, SITE_URL, WEBHOOK_SECRET
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically by Supabase.
import { createClient } from 'npm:@supabase/supabase-js@2'

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

export const admin = () =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

export const site = () => (Deno.env.get('SITE_URL') || 'https://huoma-akwete.vercel.app').replace(/\/$/, '')
export const naira = (n: number) => '₦' + Number(n || 0).toLocaleString('en-NG')
// "Lion head colour" + "Gold" -> "Lion head: Gold"
export const accentText = (i: any) => (i?.accent ? `${String(i.accent_label || 'Symbol').replace(/\s*colou?r\s*$/i, '')}: ${i.accent}` : '')
export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

// ---------- Paystack ----------
export async function paystack(path: string, init: RequestInit = {}) {
  const res = await fetch('https://api.paystack.co' + path, {
    ...init,
    headers: { Authorization: `Bearer ${Deno.env.get('PAYSTACK_SECRET_KEY')}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.status === false) throw new Error(body.message || `Paystack error ${res.status}`)
  return body.data
}

// ---------- Resend ----------
export async function sendEmail(msg: { to: string[]; subject: string; html: string; reply_to?: string }) {
  const key = Deno.env.get('RESEND_API_KEY'); const from = Deno.env.get('FROM_EMAIL')
  if (!key || !from) { console.warn('Resend not configured, email skipped'); return false }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, ...msg }),
  })
  if (!res.ok) console.error('Resend error', res.status, await res.text())
  return res.ok
}

// Brand frame shared by every email (mirrors the site: tan page, cream card, black button)
export function frame(inner: string, cta?: { label: string; href: string }) {
  const s = site()
  return `<!doctype html><html><body style="margin:0;padding:0;background:#C5AE91">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#C5AE91"><tr><td align="center" style="padding:36px 16px 48px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;font-family:Georgia,'Times New Roman',serif;color:#000">
<tr><td align="left" style="padding-bottom:30px"><a href="${s}"><img src="${s}/logo.png" width="44" alt="Huoma Akwetelier" style="display:block;border:0"></a></td></tr>
${inner}
${cta ? `<tr><td style="padding-top:30px"><a href="${cta.href}" style="display:block;background:#000;color:#E6E3CE;text-decoration:none;font-size:15px;letter-spacing:1px;padding:18px 20px;text-transform:uppercase">${esc(cta.label)} &rarr;</a></td></tr>` : ''}
<tr><td style="padding-top:34px;font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#3b3226;text-align:center">Huoma Akwetelier &middot; Handwoven in southeastern Nigeria. Formed for the world.</td></tr>
</table></td></tr></table></body></html>`
}

export function itemsTable(items: any[]) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#E6E3CE;font-family:Arial,Helvetica,sans-serif;font-size:13px">
${items.map((i) => `<tr><td style="padding:12px 14px;border-bottom:1px solid #C5AE91">
<b style="font-family:Georgia,serif;font-size:15px;text-transform:uppercase">${esc(i.name)}</b><br>
<span style="color:#3b3226">${[i.size, i.colour, accentText(i)].filter(Boolean).map(esc).join(' &bull; ')}${i.qty > 1 ? ' &bull; Qty ' + i.qty : ''}</span></td>
<td align="right" style="padding:12px 14px;border-bottom:1px solid #C5AE91;white-space:nowrap">${naira(i.unit_price * i.qty)}</td></tr>`).join('')}
</table>`
}

const MEASURES: [string, string][] = [
  ['chest', 'Chest'], ['shoulder', 'Shoulder'], ['sleeve', 'Sleeve length'], ['waist', 'Waist'], ['top', 'Top length'], ['trouser', 'Trouser length'],
]
export const measureText = (m: any) =>
  m ? MEASURES.filter(([k]) => m[k]).map(([k, l]) => `${l}: ${esc(m[k])} ${esc(m.unit)}`).join('<br>') + (m.notes ? `<br>Notes: ${esc(m.notes)}` : '') : ''

// ---------- Settling a payment (used by verify-payment and paystack-webhook) ----------
// Idempotent: the database only moves an order from pending to paid once, so emails go out once.
export async function settle(tx: any) {
  if (!tx || tx.status !== 'success' || tx.currency !== 'NGN') return { paid: false }
  const db = admin()
  const { data: changed, error } = await db.rpc('mark_order_paid', { p_reference: tx.reference, p_amount_kobo: tx.amount, p_channel: tx.channel })
  if (error) { console.error('mark_order_paid', error.message); return { paid: false, error: error.message } }
  const { data: order } = await db.from('orders').select('*, order_items(*)').eq('reference', tx.reference).single()
  if (changed && order) await orderEmails(order)
  return { paid: true, order }
}

export async function orderEmails(o: any) {
  const s = site(); const first = String(o.full_name || '').trim().split(/\s+/)[0] || 'there'
  const studio = Deno.env.get('STUDIO_EMAIL') || undefined
  const totals = `<tr><td style="padding-top:14px;font-family:Arial,Helvetica,sans-serif;font-size:13px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="padding:6px 0">Subtotal</td><td align="right">${naira(o.subtotal)}</td></tr>
<tr><td style="padding:6px 0">Delivery (${esc(o.delivery_name)})</td><td align="right">${naira(o.delivery_fee)}</td></tr>
<tr><td style="padding:8px 0;border-top:1px solid #000"><b>Total</b></td><td align="right" style="border-top:1px solid #000"><b>${naira(o.total)}</b></td></tr></table></td></tr>`
  const customer = frame(`
<tr><td align="center" style="font-size:20px;letter-spacing:10px;padding-bottom:16px">&#9671; &#9670; &#9671;</td></tr>
<tr><td align="center" style="font-family:Arial,Helvetica,sans-serif;font-size:12px;padding-bottom:10px">Order confirmed &middot; ${esc(o.code)}</td></tr>
<tr><td align="center" style="font-size:34px;line-height:1.15;font-weight:bold;text-transform:uppercase;padding-bottom:22px">The thread<br>continues</td></tr>
<tr><td align="center" style="font-size:15px;line-height:1.7;padding:0 12px 28px">Thank you, ${esc(first)}. Your order has been received. Our studio checks your selected weave and piece, and you can follow every step of its journey on our website: tap the button below, or sign in to your account at ${esc(s.replace(/^https?:\/\//, ''))}/account with this email.</td></tr>
<tr><td>${itemsTable(o.order_items || [])}</td></tr>${totals}
<tr><td style="padding-top:22px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.7"><b>Delivering to</b><br>${esc(o.full_name)}<br>${[o.street, o.city, o.state, o.country].filter(Boolean).map(esc).join(', ')}</td></tr>`,
    { label: 'Track your order', href: `${s}/track/${o.reference}` })
  const rows = (o.order_items || []).map((i: any) =>
    `<li><b>${esc(i.name)}</b> &times;${i.qty} &mdash; ${esc([i.size, i.colour, accentText(i)].filter(Boolean).join(', '))} &mdash; ${naira(i.unit_price * i.qty)}${i.measurements ? '<br>' + measureText(i.measurements) : ''}</li>`).join('')
  const studioHtml = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6"><p><b>New paid order ${esc(o.code)}</b> &mdash; ${naira(o.total)} (${esc(o.channel || '')})</p>
<p>${esc(o.full_name)}<br>${esc(o.email)}<br>WhatsApp: ${esc(o.whatsapp)}<br>${[o.street, o.city, o.state, o.country].filter(Boolean).map(esc).join(', ')}<br>Delivery: ${esc(o.delivery_name)}</p><ul>${rows}</ul>
<p><a href="${s}/admin">Open the admin dashboard</a></p></div>`
  const jobs = [sendEmail({ to: [o.email], subject: `Order confirmed ${o.code}`, html: customer, reply_to: studio })]
  if (studio) jobs.push(sendEmail({ to: [studio], subject: `New order ${o.code}: ${o.full_name} (${naira(o.total)})`, html: studioHtml }))
  await Promise.all(jobs)
}

export const STATUS_COPY: Record<string, [string, string]> = {
  confirmed: ['Your cloth is confirmed', 'Our studio has confirmed the fabric for your piece. You can follow every step on your order page.'],
  in_production: ['Your piece is in preparation', 'Our studio has started making your piece. You can follow every step on your order page.'],
  ready: ['Ready for dispatch', 'Your piece is finished and ready to leave our studio.'],
  shipped: ['Your piece is on its way', 'Your order has left the studio.'],
  delivered: ['Delivered', 'Your order has been delivered. We hope it is worn often and kept for years.'],
  cancelled: ['Order cancelled', 'Your order has been cancelled. If you have questions, reply to this email.'],
  refunded: ['Refund issued', 'Your refund has been issued. It can take a few working days to reach your account.'],
}
