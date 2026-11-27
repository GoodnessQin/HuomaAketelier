# Huoma Akwetelier: store + admin, setup guide

This repo is your waitlist project, grown into the full store. **The waitlist keeps working exactly as before** until you flip one switch in the admin. Nothing here deletes or changes waitlist data.

Stack: Vite + React (Vercel) · Supabase (database, logins, image storage, Edge Functions) · Paystack (payments) · Resend (emails).

---

## 0. What's in the box

| Part | Where |
|---|---|
| Store pages (home, shop, piece, bag, favourites, checkout, order confirmed, our story, contact, sign in, account, policies) | `src/store/` + `src/store.css` |
| Waitlist pages (unchanged look, now editable from admin) | `src/App.jsx` |
| Admin dashboard at `/admin` | `src/admin/` + `src/admin.css` |
| Database (tables, security rules, analytics) | `supabase/store.sql` |
| Payments + emails (server code) | `supabase/functions/` |
| Words/pictures defaults | `src/lib/defaults.js` |

### Page map
- `/` → waitlist **or** store homepage (switch in Admin › Settings). `/waitlist` and `/store` always work, so you can preview the store before launch.
- `/shop`, `/shop/bespoke`, `/shop/ready-to-wear`, `/shop/mesh-accessories`
- `/piece/<name>` → `/piece/<name>/confirm` → `/bag` → `/checkout` → Paystack → `/order/<reference>`
- `/favourites`, `/contact`, `/story`, `/sign-in`, `/account`, `/policies/refund|shipping|privacy|terms|copyright`
- `/odogwu`, `/reserve`, `/confirmed` (waitlist, unchanged)

---

## 0b. Your setup: a NEW Supabase project for the store

You made a separate Supabase account/project for the store. Good: the live waitlist keeps running on its own project, untouched, while you build and test the store.

**Install order on the new store project (SQL Editor, paste whole file, Run):**
1. `supabase.sql` first. It creates the `waitlist` and `admins` tables the store's admin needs. It's empty here; that's fine.
2. `supabase/store.sql` second. (Running it before step 1 fails with "relation public.admins does not exist".)
3. Make yourself admin: `insert into public.admins values ('your@email.com');` then create that user under Authentication › Users › Add user (email + password). That's your `/admin` login.

You do **not** need `update-lion-head.sql` on a new project (supabase.sql already includes it).

Then follow sections 2–5 below, using **this new project's** URL, keys and project ref everywhere. Use the Paystack **test** key until launch.

## 0c. Later: moving the waitlist into the store project

When the store is ready to go live, the waitlist moves in with it, so you end up with one database. Nothing is lost:
1. Old waitlist project › **Table Editor › waitlist › Export › CSV**.
2. New store project › **Table Editor › waitlist › Import data from CSV** (the table already exists from step 1 above, same columns).
3. Deploy the waitlist email to the new project: `supabase functions deploy send-confirmation --no-verify-jwt` and re-add its database webhook (same as you did on the old project).
4. Point huomaakwetelier.com at the store's Vercel project. The store includes the waitlist pages (`/odogwu`, `/reserve`), so first copy your newest waitlist wording into Admin › Page content › Waitlist.
5. Keep the old project paused (not deleted) for a few weeks as a backup.

Ask Claude to walk you through this when you get there; it takes about 20 minutes.

Two Supabase changes to know (both handled):
- Since 30 Oct 2026, new tables are not reachable from the website until granted. `store.sql` includes the grants.
- Since 3 Jun 2026, new Free projects can only change the sign-in email template when using custom SMTP. Section 3 sets up Resend as SMTP.

**Before taking real payments**, upgrade the store's project to Pro: Free projects pause after a week without activity, and a paused project can't take orders.

## 1. Database (10 minutes)

1. Supabase › **SQL Editor** › New query › paste all of `supabase.sql` › **Run**. Then a new query › paste all of `supabase/store.sql` › **Run**. (Both are safe to run again later.)
2. It creates the store tables, the `media` image bucket and the security rules, plus 3 collections, 3 delivery options (**placeholder fees**) and 3 sample pieces saved as **Draft** (not visible to customers).
3. Add your admin email as in 0b step 3.

What the security rules guarantee (tested):
- Visitors can read published pieces and page content, nothing else. They cannot see orders, change prices or call the payment function.
- A signed-in customer only sees orders placed with **their** email.
- Only admins can read orders, messages, subscribers and the waitlist, and upload images.
- An order can only be marked paid by the server, once, and only if the amount paid matches.

---

## 2. Paystack (the important part)

### 2a. Get your keys
1. Log in at **dashboard.paystack.com**.
2. **Settings › API Keys & Webhooks**.
3. You'll see two pairs: **Test** (`sk_test_…`, `pk_test_…`) and **Live** (`sk_live_…`, `pk_live_…`). Live keys only appear after Paystack approves your business (KYC). Start with Test.
4. You only need the **Secret key**. The site never uses the public key, because every payment is started on the server.

> ⚠️ The secret key is like your bank PIN. It goes **only** into Supabase secrets (step 4). Never into Vercel, `.env`, GitHub, WhatsApp or a chat.

### 2b. Set the webhook URL
Same page (Settings › API Keys & Webhooks):
- **Test Webhook URL** and **Live Webhook URL** →
  `https://YOUR-PROJECT.supabase.co/functions/v1/paystack-webhook`
- **Test/Live Callback URL** → leave empty (the site sets it per order).

### 2c. Turn on the channels
Settings › **Preferences**: make sure **Card** and **Bank Transfer** are enabled (the checkout's two tabs map to these). If you want to accept foreign cards for International orders, ask Paystack to enable **international payments** on your account.

### 2d. How a payment flows (so you can explain it to anyone)
1. Customer presses **Pay** → the site sends the bag to `create-order`.
2. `create-order` re-reads every **price, stock and delivery fee from the database** (so nobody can edit prices in their browser), saves a *pending* order, and asks Paystack for a payment session.
3. Paystack's secure window opens on top of your checkout. Card numbers are typed **there**, never on your site.
4. When it succeeds, two things confirm it independently:
   - the order page calls `verify-payment`, which asks Paystack directly;
   - Paystack calls your `paystack-webhook` (signed with your secret key; fake calls are rejected).
5. The first one to arrive marks the order **Paid**, reduces stock, and sends the emails. The second does nothing (no double emails).

Paystack takes amounts in **kobo**; the code converts (₦285,000 → 28,500,000 kobo). Prices in the admin are whole naira.

### 2e. Test cards (Test mode)
- Success: `4084 0840 8408 4081`, any future expiry, CVV `408`, PIN `0000`, OTP `123456`
- Bank transfer in test mode shows a dummy account; use the "I've sent the money" button.

### 2f. Going live
Swap the `PAYSTACK_SECRET_KEY` secret for your `sk_live_…` key (step 4), make sure the **Live** webhook URL is set, publish your pieces, set real delivery fees, then switch the homepage to Store.

---

## 3. Resend + sign-in emails

You already use Resend for the waitlist. Reuse the same key and verified domain.

**Customer sign-in codes** come from Supabase Auth, and we route them through Resend so they look like you:
1. Supabase › **Authentication › Emails › SMTP Settings** › Enable custom SMTP:
   Host `smtp.resend.com` · Port `465` · User `resend` · Password = your Resend API key · Sender = `studio@yourdomain.com` (verified in Resend).
2. **Authentication › Emails › Templates › Magic Link**: make the body show the code, e.g.
   `<h2>Your Huoma sign-in code</h2><p style="font-size:28px;letter-spacing:6px">{{ .Token }}</p><p>It expires in 1 hour.</p>`
3. **Authentication › URL Configuration**: Site URL = `https://YOUR-DOMAIN`.
4. **Authentication › Sign In / Providers › Email**: keep Email enabled. OTP length 6.

---

## 4. Deploy the Edge Functions

Install the Supabase CLI once (`npm i -g supabase`), then in this folder:

```bash
supabase login
supabase link --project-ref YOUR-PROJECT-REF

# secrets (server only)
supabase secrets set PAYSTACK_SECRET_KEY=sk_test_xxx
supabase secrets set SITE_URL=https://YOUR-DOMAIN
# already set for the waitlist, re-set only if missing:
# supabase secrets set RESEND_API_KEY=re_xxx FROM_EMAIL="Huoma Akwetelier <studio@yourdomain.com>" STUDIO_EMAIL=you@yourdomain.com WEBHOOK_SECRET=some-long-random-text

supabase functions deploy create-order     --no-verify-jwt
supabase functions deploy verify-payment   --no-verify-jwt
supabase functions deploy paystack-webhook --no-verify-jwt
supabase functions deploy order-update     --no-verify-jwt
supabase functions deploy store-webhook    --no-verify-jwt
```
Deploy only these five by name. Don't run `supabase functions deploy` with no name: it would also redeploy the waitlist's `send-confirmation` (same code, but no reason to touch it).
(`--no-verify-jwt` is needed because guests check out without logging in. Each function protects itself: price checks, Paystack signature, admin check or webhook secret.)

**Contact-form emails:** Supabase › **Database › Webhooks** › Create: table `inquiries`, event **Insert**, type HTTP POST, URL `https://YOUR-PROJECT.supabase.co/functions/v1/store-webhook`, header `x-webhook-secret: <your WEBHOOK_SECRET>`. (Same pattern as your waitlist webhook.)

Emails sent:
| When | To | |
|---|---|---|
| Order paid | customer + studio | "The thread continues", items, measurements, address |
| Admin presses "Save & email customer" | customer | On the loom / Ready / On its way (+tracking) / Delivered / Cancelled / Refunded |
| Contact form | studio + customer | inquiry + "Message received" |
| Waitlist reservation | unchanged | |

---

## 5. Vercel
Keep your existing `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_BRAND_WHATSAPP`, and add `VITE_SITE_URL` = `https://your-domain.com` (no slash at the end). It gives WhatsApp, Instagram and Google link previews the full address of the share picture (`public/og-image.jpg`). If you leave it out, Vercel's own address is used. Push → Vercel builds as before (`vercel.json` already rewrites all paths to the app).

---

## 6. Launch checklist
- [ ] `store.sql` run · functions deployed · secrets set · Paystack webhook URL set · inquiries webhook set
- [ ] Admin › **Pieces**: add real photos, prices, colours, sizes; **Publish**
- [ ] Admin › **Delivery & fees**: real fees (placeholders are ₦5,000 / ₦10,000 / ₦60,000)
- [ ] Admin › **Settings**: WhatsApp, studio email, Instagram
- [ ] Admin › **Page content › Policies**: read and adjust (starter text, not legal advice)
- [ ] Place a full test order with the test card, check both emails, mark it Shipped and check that email
- [ ] Switch Paystack to live key → Admin › Settings › **Store (open the shop)**

---

## 7. Accounts: how it works and why
- **Guest checkout, always.** Nobody has to sign in to buy. The email typed at checkout is saved on the order (not used to create an account).
- **Optional sign-in, no password.** At `/sign-in` the customer types their email and gets a 6-digit code. Once in, **every order ever placed with that email appears automatically** (past guest orders included), with live status and tracking. They can save addresses, name/WhatsApp (prefilled at checkout) and switch marketing emails on/off.
- This is the lowest-friction model for a luxury, low-volume store: no forgotten passwords, but customers still get order history.
- Favourites and the bag live in the browser (no sign-in needed).

---

## 8. What I changed from the designs, and why
1. **Card number field removed from checkout.** Collecting card numbers on your own page would break card-security rules (PCI-DSS) and isn't how Paystack works. The Card / Bank Transfer tabs stay; Paystack's secure window collects the details.
2. **Checkout step numbers**: the design had "03. Payment" twice; it's now 04.
3. **Order confirmed, step 3** repeated "Your piece is prepared"; now "Your piece is on its way".
4. **Prices** show `₦` (the design used `#` as a stand-in).
5. **Shop cards** show each piece's own name and line (the design repeated the collection names as placeholders).
6. **Confirm page** label "Color" → "Colour" to match the rest of the site (British spelling throughout).

## 9. Things your UI was missing, now added in the same style (please review)
1. **Mobile design**: both "Akwete 1" and "Akwete 2" zips contained the same 15 desktop screens; no mobile screens arrived. I built mobile following your waitlist's mobile patterns (hamburger menu, stacked cards, bottom sheets). Send the mobile files if you want them matched exactly.
2. **Account icon** in the header (desktop) and Account in the mobile menu. The header design had no way to reach the profile.
3. **Empty bag** state (from your reference screenshot, restyled): "Your bag is empty", Continue shopping, "Have an account? Log in to check out faster."
4. **Sign-in** and **Account (Orders / Profile)** pages, restyled from your references. No Shop Pay button (that was Shopify's).
5. **Bag**: subtotal line and a quantity control for in-stock pieces (bespoke stays one-per-line).
6. **Filter & sort**: the design had no sort options; added Featured / Newest / Price.
7. **Checkout**: "Email me with news and offers" tick box; a **Country** field that appears for International delivery (the design had none, so couriers couldn't deliver abroad).
8. **Search** shows matching pieces with thumbnails as you type, under "Popular now".
9. **Out of stock** pieces: button becomes "Ask about this piece" (WhatsApp).
10. **"Add to bag" on homepage cards**: for pieces with colour/size options it opens the piece page to choose first (can't guess a size for a bespoke piece).
11. **Favourites › Checkout** goes to the bag. If the bag is empty it shows "Explore pieces". You may prefer "Add all to bag"; tell me.
12. **Payment states**: "Confirming your payment…", "Payment not completed" (with retry + WhatsApp), and a 404 page.
13. Policy pages (Refund, Shipping, Privacy, Terms, Copyright) with starter text, editable in admin.

## 10. Admin dashboard (`/admin`)
Overview analytics (revenue, orders, average order, visitors, conversion, shopping funnel, best sellers, most viewed, low stock, waitlist/subscriber counts) · Orders (fulfilment tabs, full detail incl. measurements, status + tracking, email customer, WhatsApp link, CSV) · Pieces (photos with auto-resize, price, colours, sizes, "My measurement", stock, made-for-you vs in-stock, featured, draft/live, duplicate) · Collections · Delivery & fees · Page content (every page incl. waitlist piece, gallery and colours) · Inquiries · Subscribers (CSV) · Waitlist (your old list + CSV + colour counts) · Settings (homepage switch, contact details, admins).

## 11. Known limits / next steps
- **WhatsApp messages** are not sent automatically (the confirmation text says "email and WhatsApp"). Automatic WhatsApp needs the WhatsApp Business API (Meta, Twilio or Termii). Until then, the admin's order view has a one-tap WhatsApp button per customer. Either set that up or edit the text in Page content › Order confirmed.
- Stock is reserved at payment, not when added to the bag. Two people buying the very last piece at the same second is possible; the second one would need a refund. Fine at your volume; ask if you want stricter holds.
- Prices are naira only. International customers pay in naira by card.
- Placeholder photos in `public/seed/` are crops from your design files; replace them via the admin.
