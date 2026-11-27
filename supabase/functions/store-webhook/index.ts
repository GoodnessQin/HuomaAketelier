// Database Webhook target for new contact-page inquiries (table: inquiries, event: Insert).
// Emails the studio, and sends the customer a short "Message received" note.
// Same WEBHOOK_SECRET header pattern as the waitlist's send-confirmation function.
// Deploy: supabase functions deploy store-webhook --no-verify-jwt
import { esc, frame, sendEmail, site } from '../_shared/common.ts'

Deno.serve(async (req) => {
  if (req.headers.get('x-webhook-secret') !== Deno.env.get('WEBHOOK_SECRET')) return new Response('forbidden', { status: 403 })
  let p: any
  try { p = await req.json() } catch { return new Response('bad request', { status: 400 }) }
  const r = p?.record
  if (p?.type !== 'INSERT' || p?.table !== 'inquiries' || !r) return new Response('ignored')

  const studio = Deno.env.get('STUDIO_EMAIL')
  const first = String(r.full_name || '').trim().split(/\s+/)[0] || 'there'
  const jobs = [sendEmail({
    to: [r.email], subject: 'Message received · Huoma Akwetelier', reply_to: studio || undefined,
    html: frame(`
<tr><td align="center" style="font-size:20px;letter-spacing:10px;padding-bottom:16px">&#9671; &#9670; &#9671;</td></tr>
<tr><td align="center" style="font-size:32px;font-weight:bold;text-transform:uppercase;padding-bottom:20px">Message received</td></tr>
<tr><td align="center" style="font-size:15px;line-height:1.7;padding:0 12px">Thank you, ${esc(first)}. Our studio will reply soon.</td></tr>`, { label: 'Return home', href: site() }),
  })]
  if (studio) jobs.push(sendEmail({
    to: [studio], reply_to: r.email, subject: `New inquiry: ${r.full_name}${r.piece ? ' · ' + r.piece : ''}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6"><p><b>${esc(r.full_name)}</b> &lt;${esc(r.email)}&gt;</p>
<p><b>Piece or occasion:</b> ${esc(r.piece || '-')}</p><p style="white-space:pre-wrap">${esc(r.message)}</p><p>Reply to this email to answer them directly.</p></div>`,
  }))
  await Promise.all(jobs)
  return new Response('ok')
})
