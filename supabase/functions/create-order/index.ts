// Creates a pending order from the bag and starts a Paystack transaction.
// Prices, stock and delivery fees are always read from the database here, never trusted from the browser.
// Deploy: supabase functions deploy create-order --no-verify-jwt
import { admin, cors, json, paystack, site } from '../_shared/common.ts'

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const MEASURE_KEYS = ['chest', 'shoulder', 'sleeve', 'waist', 'top', 'trouser']
const clean = (s: unknown, max = 200) => String(s ?? '').trim().slice(0, max)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  let b: any
  try { b = await req.json() } catch { return json({ error: 'Bad request' }, 400) }

  const contact = b.contact || {}, address = b.address || {}
  const email = clean(contact.email, 160).toLowerCase()
  const whatsapp = clean(contact.whatsapp, 20)
  const fullName = clean(address.full_name, 120)
  const channel = b.channel === 'bank_transfer' ? 'bank_transfer' : 'card'
  const errors: string[] = []
  if (!EMAIL.test(email)) errors.push('email')
  if (!/^\+[0-9]{7,15}$/.test(whatsapp)) errors.push('whatsapp')
  if (fullName.length < 2) errors.push('full_name')
  if (clean(address.street).length < 3) errors.push('street')
  if (clean(address.city).length < 2) errors.push('city')
  if (clean(address.state).length < 2) errors.push('state')
  const items = Array.isArray(b.items) ? b.items.slice(0, 30) : []
  if (!items.length) errors.push('items')
  if (errors.length) return json({ error: 'Please check your details.', fields: errors }, 400)

  const db = admin()
  const ids = [...new Set(items.map((i: any) => String(i.product_id)))]
  const { data: products, error: pe } = await db.from('products').select('*').in('id', ids).eq('status', 'active')
  if (pe) return json({ error: 'Could not load pieces.' }, 500)
  const byId = new Map((products || []).map((p: any) => [p.id, p]))

  const lines: any[] = []
  const wanted = new Map<string, number>()
  for (const it of items) {
    const p: any = byId.get(String(it.product_id))
    if (!p) return json({ error: 'A piece in your bag is no longer available. Please remove it and try again.' }, 409)
    const qty = Math.max(1, Math.min(20, Math.floor(Number(it.qty) || 1)))
    const colours = (p.colours || []).map((c: any) => c.name)
    const colour = colours.length ? clean(it.colour, 40) : null
    if (colours.length && !colours.includes(colour)) return json({ error: `Choose a colour for ${p.name}.` }, 400)
    // Symbol colour (e.g. lion head): required, and must be one the piece offers
    const accents = p.accents_enabled ? (p.accents || []).map((c: any) => c.name) : []
    const accent = accents.length ? clean(it.accent, 40) : null
    if (accents.length && !accents.includes(accent)) return json({ error: `Choose a ${p.accent_label || 'symbol colour'} for ${p.name}.` }, 400)
    let size: string | null = null, measurements: any = null
    if (p.fabric_only) {
      // Sold as fabric: never take a size or measurements, whatever the browser sends
    } else if (it.size === 'custom') {
      if (!p.custom_measure) return json({ error: `${p.name} is not made to measure.` }, 400)
      const m = it.measurements || {}
      if (MEASURE_KEYS.some((k) => !(Number(m[k]) > 0))) return json({ error: `Please complete your measurements for ${p.name}.` }, 400)
      measurements = { unit: m.unit === 'in' ? 'in' : 'cm', notes: clean(m.notes, 500), ...Object.fromEntries(MEASURE_KEYS.map((k) => [k, String(Number(m[k]))])) }
      size = 'My measurement'
    } else if ((p.sizes || []).length) {
      if (!p.sizes.includes(it.size)) return json({ error: `Choose a size for ${p.name}.` }, 400)
      size = it.size
    }
    if (!p.made_to_order && p.stock !== null) {
      const total = (wanted.get(p.id) || 0) + qty
      wanted.set(p.id, total)
      if (total > p.stock) return json({ error: p.stock ? `Only ${p.stock} of ${p.name} left.` : `${p.name} is out of stock.` }, 409)
    }
    lines.push({ product_id: p.id, name: p.name, collection: p.collection, image: (p.images || [])[0] || null, colour, size, measurements,
      accent, accent_label: accent ? p.accent_label : null,
      unit_price: p.price, qty, made_to_order: p.made_to_order, lead_time: p.lead_time })
  }

  const { data: method } = await db.from('delivery_methods').select('*').eq('id', clean(b.delivery_method, 40)).eq('active', true).maybeSingle()
  if (!method) return json({ error: 'Choose a delivery method.', fields: ['delivery'] }, 400)
  // The delivery option must match the address (the checkout shows only matching options)
  const country = clean(address.country, 60) || 'Nigeria'
  const inNigeria = /^nigeria$/i.test(country)
  if (method.international && inNigeria) return json({ error: 'International delivery is for addresses outside Nigeria.', fields: ['delivery'] }, 400)
  if (!method.international && !inNigeria) return json({ error: 'Choose International delivery for addresses outside Nigeria.', fields: ['delivery'] }, 400)
  if (/lagos/i.test(method.name) && !/lagos/i.test(clean(address.state, 80))) return json({ error: `${method.name} delivery is only for Lagos addresses.`, fields: ['delivery'] }, 400)

  const subtotal = lines.reduce((s, l) => s + l.unit_price * l.qty, 0)
  const total = subtotal + method.fee
  if (total < 100) return json({ error: 'This order total is not valid yet. Please contact the studio.' }, 400)

  const reference = 'HA' + Date.now().toString(36).toUpperCase() + crypto.randomUUID().slice(0, 6).toUpperCase()
  const { data: order, error: oe } = await db.from('orders').insert({
    reference, email, whatsapp, full_name: fullName, country, state: clean(address.state, 80), city: clean(address.city, 80),
    street: clean(address.street, 240), delivery_method: method.id, delivery_name: method.name, delivery_fee: method.fee,
    subtotal, total, channel, marketing: !!b.marketing,
  }).select('id, code').single()
  if (oe) { console.error(oe); return json({ error: 'Could not create your order. Please try again.' }, 500) }
  const { error: ie } = await db.from('order_items').insert(lines.map((l) => ({ ...l, order_id: order.id })))
  if (ie) { console.error(ie); await db.from('orders').delete().eq('id', order.id); return json({ error: 'Could not create your order.' }, 500) }

  try {
    const tx = await paystack('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        email, amount: total * 100, currency: 'NGN', reference, channels: [channel],
        callback_url: `${site()}/order/${reference}`,
        metadata: { order_code: order.code, cancel_action: `${site()}/checkout`,
          custom_fields: [{ display_name: 'Order', variable_name: 'order_code', value: order.code }] },
      }),
    })
    return json({ reference, code: order.code, access_code: tx.access_code, authorization_url: tx.authorization_url })
  } catch (e) {
    console.error('paystack init', e)
    await db.from('orders').update({ status: 'failed', admin_note: 'Paystack init failed: ' + String(e) }).eq('id', order.id)
    return json({ error: 'Payment could not start. Please try again in a moment.' }, 502)
  }
})
