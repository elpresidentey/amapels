# Delivery zones, checkout, gifting & fulfilment

Everything about how AMAPELS prices a bag, charges delivery by zone, accepts
gift orders, confirms payment and lets admins fulfil orders. For the Bachs API
client and webhook signature details see
[`docs/BACHS_PAYMENTS.md`](./BACHS_PAYMENTS.md).

The fee logic lives in one module, `src/lib/delivery.ts` +
`src/lib/deliveryRates.ts`, so a live courier rates API can be plugged in later
without touching the checkout page.

---

## 1. One-time setup

### 1.1 Apply the database migration (required)

Run
[`supabase/migrations/20261226090000_delivery_zones_gifting.sql`](../supabase/migrations/20261226090000_delivery_zones_gifting.sql)
once against the project in `NEXT_PUBLIC_SUPABASE_URL`.

Easiest path: Supabase Dashboard → **SQL Editor** → New query → paste the whole
file → **Run**. Or with the CLI: `supabase db push`.

The migration is idempotent and safe to re-run. It:

- creates `delivery_zones` and seeds four placeholder zones (only when the
  table is empty — admin edits are never overwritten),
- adds the order columns `recipient_name`, `recipient_phone`, `gift_note`,
  `delivery_zone_id`, `delivery_zone_name`, `delivery_option`,
  `delivery_eta_min_days`, `delivery_eta_max_days`, `delivery_area`,
  `delivery_landmark`, `discount_total`, `checkout_token`,
- renames legacy `processing` orders to `packed`,
- creates `payment_events` (webhook dedupe + audit trail),
- adds the supporting indexes,
- enables RLS and revokes `anon`/`authenticated` access on the new tables.

**Do not deploy before this migration is applied.** Checkout, Admin → Delivery
and the webhook all need the new tables/columns.

Verify in the SQL editor:

```sql
select name, states, standard_fee, express_fee from delivery_zones order by sort_order;
select column_name from information_schema.columns
  where table_name = 'orders' and column_name in ('recipient_name','delivery_zone_id','checkout_token');
select count(*) from payment_events;
```

### 1.2 Environment variables

| Variable | Required | Notes |
| - | - | - |
| `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | yes (existing) | Server routes use the service role key. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `SECRET_KEY` | yes (existing) | Admin login and session cookie. |
| `BACHS_API_KEY` | yes | `sk_sandbox_...` or `sk_live_...`. Server only. |
| `BACHS_WEBHOOK_SECRET` | yes | Signing secret from Bachs Developer Portal → Webhooks. Missing → webhook answers **500** and no payment can be confirmed by webhook. Must match the server value when running tests locally. |
| `NEXT_PUBLIC_SITE_URL` | recommended | Public origin for Bachs `success_url` / `cancel_url` (`/checkout/complete?reference=...` and `/checkout`). Falls back to Vercel's production URL env vars. Localhost is not accepted by Bachs, so return URLs are omitted locally. |
| `CRON_SECRET` | recommended | Bearer token for `GET/POST /api/cron/sweep-orders`. Vercel Cron sends it automatically. |
| `RESEND_API_KEY` / `EMAIL_FROM` / `EMAIL_REPLY_TO` | recommended | Transactional email delivery (Resend or Gmail SMTP). Without it confirmation and status emails are skipped with a log. |
| `ORDER_ALERT_EMAIL` | optional | Where paid-order alerts go (comma-separated for several recipients). Defaults to `ADMIN_EMAIL`. |

Put values in `.env.local` for development and in the Vercel project for
production. Never prefix secrets with `NEXT_PUBLIC_`.

### 1.3 Abandoned-checkout sweep

`vercel.json` schedules `GET /api/cron/sweep-orders` once a day
(`0 2 * * *`, 03:00 WAT). It marks `pending` orders as `abandoned` when they are
older than 24 hours or their Bachs session expiry (`metadata.bachs_expires_at`)
has passed. Paid orders are never touched. If you are on a Pro plan you can
tighten the schedule (e.g. `0 * * * *`).

Admins can also run the sweep on demand from **Admin → Orders → Sweep stale
orders**, or with `Authorization: Bearer $CRON_SECRET`.

---

## 2. Delivery zones

- **Admin → Delivery** (`/admin/delivery`) lists zones with fees, ETAs, states
  and active/express toggles, plus any Nigerian states not covered by an active
  zone.
- A zone owns a set of **canonical states** from `NIGERIAN_STATES` in
  `src/lib/delivery.ts` (`FCT - Abuja`, `Lagos`, …). Aliases such as `FCT`,
  `Abuja`, `F.C.T.` normalise to `FCT - Abuja`; unknown states return a
  validation error at checkout.
- Two **active** zones cannot claim the same state (`409 STATE_CONFLICT`).
  Inactive zones do not conflict.
- Fees are placeholders seeded once; edit them in the admin UI at any time.
  The **area** and optional **landmark** are free-text address details stored
  on the order, not zone selectors.

Seeded placeholder zones (all 36 states + FCT):

| Zone | Standard fee / ETA | Express fee / ETA | States |
| - | - | - | - |
| Abuja (FCT) | ₦3,000 · 1–2 days | ₦5,000 · 0–1 day | FCT - Abuja |
| Nearby states | ₦4,000 · 2–4 days | ₦6,500 · 1–2 days | Nasarawa, Niger, Kogi, Kaduna, Kwara, Benue, Plateau, Lagos, Ogun, Oyo, Osun, Ekiti, Ondo |
| Rest of Nigeria | ₦5,000 · 3–6 days | ₦7,500 · 2–3 days | Anambra, Enugu, Ebonyi, Abia, Imo, Delta, Edo, Akwa Ibom, Cross River, Rivers, Kano, Katsina, Jigawa, Bauchi, Gombe |
| Remote areas | ₦6,500 · 5–8 days | ₦9,000 · 3–5 days | Borno, Yobe, Adamawa, Taraba, Sokoto, Kebbi, Zamfara, Bayelsa |

If no active zone covers the customer's state, both the quote and checkout
return **`422 NO_DELIVERY_ZONE`** and no payment session is created.

---

## 3. Pricing rules (server is the source of truth)

All maths lives in `src/lib/pricing.ts` and is used by the quote endpoint,
checkout endpoint, webhook/verification and receipts:

```
subtotal      = sum(server catalogue price × quantity)
discount      = 0 for now (server-computed; no coupon UI yet)
tax           = round(subtotal − discount) × 7.5%   VAT on items only
shipping      = selected delivery option fee from the matching zone (never VATable)
total         = subtotal − discount + shipping + tax
```

- **Browser amounts are never trusted.** `/api/bachs/checkout` re-prices every
  line from the Supabase product catalogue (checks existence, availability,
  stock, valid price), re-quotes delivery from `delivery_zones`, and only then
  creates the pending order and the Bachs session for its own `total`.
- Browser-supplied item `price`/`subtotal`/`total` and top-level `subtotal`/
  `shippingCost`/`total` fields are ignored.
- The browser sends the `expectedTotal` it showed the customer. If it differs
  from the server total by more than ₦0.50, checkout returns
  **`409 PRICE_CHANGED`** with fresh `totals`, `quote` and `items` prices so the
  page can update and ask the customer to review again. No order or session is
  created.
- Checkout errors: `409 ITEM_UNAVAILABLE` / `INSUFFICIENT_STOCK` /
  `INVALID_PRICE`, `422 NO_DELIVERY_ZONE`, `422 OPTION_UNAVAILABLE`,
  `400 INVALID_CHECKOUT` (with `details`), `400 INVALID_DELIVERY_OPTION`,
  `502` when Bachs session creation fails.
- `POST /api/checkout/quote` is read-only and rate-limited; the checkout page
  debounces it (300 ms) and aborts stale requests. `POST /api/bachs/checkout`
  allows 60 requests / 10 min per IP, quotes 240 / min.

---

## 4. Checkout flow, gifting & order snapshot

`/checkout` is a four-step flow:

1. **Contact** — name, email, phone (guest checkout, optional newsletter).
2. **Delivery address** — state, area, street, landmark (optional), postal code.
3. **Delivery option** — Standard / Express for the matched zone, showing fee
   and estimated days. If the stored option is unavailable for the new zone, the
   page auto-selects `standard`. A live order summary shows thumbnails, prices,
   delivery fee, VAT and total; on mobile it collapses.
4. **Review & pay** — pay button disabled unless a valid delivery option has a
   server quote. Gifting fields (separate recipient name, recipient phone,
   optional gift note ≤ 300 chars) live in the flow; ticking gift or filling any
   recipient/gift field requires recipient name + valid Nigerian phone.

When the customer pays:

- `POST /api/bachs/checkout` stores a full snapshot on the order: customer,
  items, `shipping_address` (with `area`/`landmark` and `city` = area for
  legacy readers), `shipping_cost`, `discount_total`, `tax`, `total`,
  `delivery_zone_id`, `delivery_zone_name`, `delivery_option`,
  `delivery_eta_min_days/max`, `delivery_area`, `delivery_landmark`,
  `recipient_*`, `gift_note`, `checkout_token`, metadata timeline.
- Each browser keeps a persisted `checkoutToken` (`chk_<uuid>`). A new checkout
  attempt with the same token marks older `pending` orders `abandoned` first,
  so editing the address never leaves two live sessions. A late payment on an
  abandoned session still matches and fulfils that older order (Bachs has no
  cancel/expire-session API).
- **Packing slip** at `/admin/orders/[id]/packing-slip` (linked from Admin →
  Orders) shows recipient, address, items and gift note **without any prices**.
  The customer email and `/order-confirmation` / printable receipt remain the
  priced receipt.
- The page opens the Bachs overlay; on `checkout.completed` it goes to
  `/checkout/complete` (supports `checkout_id` or `reference`) which calls
  `POST /api/bachs/verify` and polls while the server answers
  `409 CHECKOUT_NOT_READY`.

---

## 5. Payment confirmation & webhooks

An order is marked `paid` **only** after server verification or a signed
webhook, and only when the order is not already paid. Both paths call
`fulfilOrder` in `src/lib/orderPayments.ts`, which:

1. checks `currency === NGN`, `amount` matches `order.total` (within ₦0.01)
   and, when both are present, the payment reference matches
   (`assertPaymentMatchesOrder`),
2. atomically flips `payment_status` to `paid` only if it isn't already paid
   (so concurrent webhook + browser verify send the confirmation email once),
3. sends the priced customer confirmation email and a paid-order alert to the
   store owner (`ORDER_ALERT_EMAIL`, falling back to `ADMIN_EMAIL`), then
   subscribes to the newsletter when `metadata.marketingOptIn === true`.
   Both emails send once; mail failures never fail fulfilment.

### Webhook (`POST /api/bachs/webhook`)

- Requires `BACHS_WEBHOOK_SECRET`; verifies `X-Bachs-Signature-V2`
  (`t=<unix>,v1=<hex hmac-sha256 of "<t>.<rawBody>">`, 300 s tolerance) over the
  raw body before parsing. Invalid → `400`; secret missing → `500`.
- Dedupe/audit table `payment_events`: key is `bachs:evt:<event.id>`, or
  `bachs:body:<sha256(rawBody).slice(0,32)>` when the event has no id.
  Already-processed events return `200 { received: true, duplicate: true }`.
- Outcomes (`200 { received: true, outcome }`):
  - `checkout.completed` with `payment_status` `paid`/`succeeded`, or
    `collection.succeeded` with status `SUCCEEDED`/`OVERPAID`:
    `paid`, `already_paid`, `mismatch` (order left pending, error recorded),
    or `order_not_found`.
  - `collection.failed`, `collection.underpaid`, `checkout.expired`:
    `marked_failed` (only from `pending`), `ignored_paid_order` (never
    downgrades a paid order), `ignored_<status>`, or `order_not_found`.
  - Unrecognised event types → `200 { received: true, ignored: true }`.
  - `collection.underpaid` with status `ACCEPTED`, and unknown
    `collection.succeeded` statuses, are recorded as `ignored_needs_review`
    for a human; they never auto-fulfil.
- Processing failures return `500` with `processed_at` left null so Bachs
  retries; non-retryable outcomes (`mismatch`, `ignored_*`, `order_not_found`)
  are marked processed.

### Browser verification (`POST /api/bachs/verify`)

- Body `{ checkoutId }` or `{ reference }` (resolves `metadata.bachs_checkout_id`;
  returns `409 CHECKOUT_NOT_READY` until it exists).
- Fetches the session from Bachs; `200 { success: true, order }` on paid with
  matching totals; `409` while open/expired; `422` on mismatch; `404` when no
  order matches; `502` if Bachs is unreachable.

---

## 6. Fulfilment & admin orders

Statuses: `pending → packed → shipped → delivered`, plus `cancelled`.
Legacy `processing` is treated and serialised as `packed`.

- Only webhook/verify can set `payment_status = 'paid'`. `PUT /api/orders/[id]`
  rejects `status: 'paid'` with `400 INVALID_STATUS`.
- **Admin → Orders** gates Packed/Shipped/Delivered on
  `paymentStatus === 'paid'` (`409 ORDER_NOT_PAID` otherwise). Cancelling an
  unpaid or non-final order is allowed.
- `delivered` and `cancelled` are final (`409 ORDER_FINAL`).
- Admins can edit tracking number, estimated delivery (ETA text) and add a
  fulfilment note; every change appends to `metadata.timeline`, and payment
  events are shown in the order drawer.
- Customer status emails go out automatically when a paid order moves to
  `packed`, `shipped`, `delivered` or `cancelled`, or when tracking details are
  added while packed/shipped. They include the order number, status, tracking
  number, ETA, note and a `/track-order` link. Note-only edits send no email.
  The admin toast confirms when a customer email was sent; mail failures never
  block the update.
- **Admin → Orders** has payment/status filters, per-order detail
  (`GET /api/orders/[id]` returns `{ order, paymentEvents }`), the sweep button
  and the packing-slip link.
- Public `POST /api/orders` is locked to admins. `GET /api/orders` requires an
  admin and supports `paymentStatus`, `status`, `search`, `page`, `limit`.
- Customer tracking (`POST /api/orders/track`) accepts order number or tracking
  number + email and returns the normalised status, timeline, tracking number
  and zone ETA.

---

## 7. How to test each "done when" case

Start the app (`npm run dev`, or point the scripts at a hosted sandbox with
`--base-url=https://...`). The scripts read `.env` then `.env.local` then the
process environment and never print secrets. Both use only public HTTP
endpoints; they need the admin credentials and `BACHS_WEBHOOK_SECRET` on the
server.

### 7.1 Automated checks

```bash
# Non-destructive: quotes across zones, fee/VAT/total maths, fake browser
# prices, tampered expectedTotal, gifting/option validation, 422 no-zone,
# signature rejection, admin route locks. Creates no orders.
node scripts/test-delivery-checkout.mjs

# Full sandbox run: creates sandbox orders through /api/bachs/checkout,
# drives signed webhooks, admin fulfilment, attempt isolation and sweep.
node scripts/test-delivery-checkout.mjs --full

# Optional flags
#   --base-url=https://amapelsng.com     # test a deployed environment
#   --email=you+qa@example.com           # where paid-order emails go
#                                          (default amapelsng+checkout-qa@gmail.com)
```

What the scripts assert, mapped to the requirements:

| Requirement | Covered by |
| - | - |
| Orders to different zones charge correct totals | default: quote checks per zone (fees, ETAs, 7.5% VAT on items only, totals differ by zone) and `--full` creates orders in two zones/options and checks the stored snapshot and fee. |
| Tampered amounts rejected | default: fake browser prices ignored, `expectedTotal=1` / −₦100 → `409 PRICE_CHANGED` with server total, order count unchanged; `--full`: underpaid and wrong-currency webhooks → `mismatch`, order stays `pending`; wrong-currency verification returns `422`. |
| Failed payments create no paid orders | `--full`: `collection.failed` → order becomes `payment_status='failed'`, `status='pending'`, admin cannot pack (`409 ORDER_NOT_PAID`) but can cancel; duplicate failed event returns `duplicate:true`. |
| Duplicate webhooks handled | `--full`: same event id twice → `duplicate:true`; no-id event deduped by raw-body hash; new event for an already-paid order → `already_paid`; late failure after paid → `ignored_paid_order`. |
| No zone → payment blocked | default: `422 NO_DELIVERY_ZONE` for an uncovered state (quote + checkout). If all 37 states are covered, leave one unassigned in Admin → Delivery, or run `--full`, which temporarily removes one state from a zone (or deactivates a zone) and restores it in a `finally` block. |
| Gifting & packing slip | default: missing recipient / bad phone / note > 300 chars → `400`; `--full`: recipient, phone and note stored on the order and exposed to the admin packing slip (no prices — verify manually in `/admin/orders/<id>/packing-slip`). |
| Server-side totals | default: quote totals recomputed independently; `--full`: stored `subtotal`, `tax`, `shipping_cost`, `total`, zone/option/ETA snapshot match the quote and delivery response. |
| Address changes before payment | `--full`: two checkouts sharing a `checkoutToken` → older pending order becomes `abandoned`, newer stays `pending`; late paid webhook on the abandoned session still fulfils it. |
| Admin fulfilment statuses | `--full`: `paid` can't be set manually; unpaid can't be packed; paid → packed → shipped (tracking + ETA + note) → delivered; delivered/cancelled final; timeline and payment events recorded; tracking endpoint returns delivered order. |
| Invalid webhook signatures | default and `--full`: mis-signed webhook → `400`. |
| Sweep endpoint | `--full`: anonymous caller `401`, admin `200 { success, swept }`, and Bearer `$CRON_SECRET` if `CRON_SECRET` is exported locally. |

`--full` notes:

- It requires `BACHS_WEBHOOK_SECRET` in env / `.env.local` / `.env` matching the
  server, and a valid sandbox `BACHS_API_KEY` on the server.
- It creates real rows in Supabase and real Bachs sandbox sessions, and paid
  webhooks trigger the real customer confirmation and owner alert emails, while
  admin status transitions trigger real status emails. Point `--email=` at an
  inbox you control (and configure `ORDER_ALERT_EMAIL` if testing against a live
  owner inbox); test orders are printed at the end for cleanup.
- It does not enter card details in the Bachs overlay; payment results are
  simulated with correctly signed webhooks.

### 7.2 Manual signed-webhook CLI

For checking a specific order created in the UI (e.g. after paying or failing in
the Bachs sandbox overlay):

```bash
# Mark a pending order paid manually (amount must equal the order total)
node scripts/test-bachs-webhook.mjs --reference=AMP-XXXX --amount=105337.50

# Declined / failed payment
node scripts/test-bachs-webhook.mjs --reference=AMP-XXXX --amount=105337.50 \
  --type=collection.failed

# Dedupe check: send the same event twice (second returns duplicate:true)
node scripts/test-bachs-webhook.mjs --reference=AMP-XXXX --amount=105337.50 \
  --event-id=evt_manual_1 --twice

# Wrong amount (server answers 200 outcome=mismatch, order stays unpaid)
node scripts/test-bachs-webhook.mjs --reference=AMP-XXXX --amount=1

# Invalid signature (server must answer 400)
node scripts/test-bachs-webhook.mjs --reference=AMP-XXXX --amount=105337.50 \
  --bad-signature

# Pick the order in Admin → Orders to read its payment reference, and its total.
# Other flags: --checkout-id=..., --order-id=..., --currency=USD,
# --payment-status=..., --status=..., --event-id= (empty => test body-hash
# dedupe), --timestamp=<unix>, --url=<origin>, --secret=<secret>.
```

### 7.3 Manual UI checks

1. **Zones**: sign in at `/admin/login`, open `/admin/delivery`. Edit a fee,
   toggle express, add/remove a state, confirm saving works and uncovered states
   are listed. Open checkout for that state and confirm the new fee/ETA appears.
2. **Totals across zones**: add an item to the cart, checkout with Abuja, Lagos
   and a remote state; confirm the summary shows zone delivery fee, 7.5% VAT on
   items only, and that the totals match what Bachs asks you to pay. Check the
   order in Admin → Orders and in Supabase.
3. **Tampering**: in the checkout request (or with the script) send a fake
   `expectedTotal`/price; the server must reject with `PRICE_CHANGED` or charge
   the server total — never the browser number.
4. **Failed payment**: pay with the declined sandbox card
   (`4000 0000 0000 0002`); the confirmation page should stay on an error /
   pending state, and Admin → Orders must show the order unpaid (`pending` or
   `failed`) and refuse Packed/Shipped/Delivered. Repeat with a successful
   sandbox card to see it become `paid` and the confirmation email arrive.
5. **Gifting**: place a gift order; open the packing slip from Admin → Orders
   and confirm there are no prices; check the customer email/receipt does show
   prices and the gift note.
6. **Fulfilment**: on a paid order in Admin → Orders move it through packed →
   shipped (add tracking) → delivered; check the customer `/track-order` page
   and the timeline/events in the drawer.
7. **Abandoned / edited address**: start checkout, go back, change the address
   and pay. Only one order should be `pending`/`paid` for that browser token;
   older attempts show `abandoned` in Admin → Orders.
8. **Mobile / dark mode**: check `/checkout` at a narrow width (collapsible
   summary, progress bar, inline errors, loading states) in light and dark.

---

## 8. API reference (quick)

| Endpoint | Auth | Purpose |
| - | - | - |
| `POST /api/checkout/quote` | none (rate-limited) | `{ items:[{productId,quantity}], state }` → `{ items, pricing, state, zone, options:[{code,label,fee,eta*,etaLabel,totals}] }`. |
| `POST /api/bachs/checkout` | none (rate-limited) | Validates/creates the pending order snapshot and Bachs session; returns `checkoutId`, `checkoutUrl`, `orderNumber`, `reference`, `totals`, `delivery`. |
| `POST /api/bachs/verify` | none | Confirms a paid session and fulfils once. |
| `POST /api/bachs/webhook` | Bachs signature | Dedupes and applies payment events. |
| `GET /api/orders` | admin | List orders (`paymentStatus`, `status`, `search`, `page`, `limit`). |
| `POST /api/orders` | admin | Manual order creation (public is locked). |
| `GET /api/orders/[id]` | admin | `{ order, paymentEvents }`. |
| `PUT /api/orders/[id]` | admin | `{ status, trackingNumber?, estimatedDelivery?, note? }` with paid/final guards. |
| `GET/POST /api/admin/delivery-zones` | admin | List (`+ uncoveredStates`) / create zone (`409 STATE_CONFLICT`). |
| `GET/PATCH/DELETE /api/admin/delivery-zones/[id]` | admin | Read / partial update / delete a zone. |
| `GET/POST /api/cron/sweep-orders` | `CRON_SECRET` Bearer or admin | Mark stale pending orders abandoned. |
| `POST /api/orders/track` | none (rate-limited) | Customer tracking by order/tracking number + email. |

`GET /api/orders` serialises `status` with `processing` mapped to `packed` and
includes `_id`, delivery snapshot, gifting fields, `discountTotal` and
`timeline` in each order.

---

## 9. Troubleshooting

| Symptom | Likely cause / fix |
| - | - |
| `GET /api/admin/delivery-zones` returns 500; quote/checkout 500 | Migration not applied. Run `supabase/migrations/20261226090000_delivery_zones_gifting.sql`. |
| Webhook returns 500 "Webhook is not configured" | `BACHS_WEBHOOK_SECRET` missing on the server. |
| Webhook returns 400 "Invalid signature" for real Bachs events | `BACHS_WEBHOOK_SECRET` doesn't match the endpoint signing secret, or a proxy altered the raw body. |
| Checkout returns 502 | Bachs unreachable or `BACHS_API_KEY` invalid/for the wrong environment (`sk_sandbox_` → sandbox-api.bachs.io). |
| `422 NO_DELIVERY_ZONE` | The state isn't in any active zone (or the zone is inactive). Add it in Admin → Delivery. |
| `409 PRICE_CHANGED` | Price/fee changed since the quote. The page updates the summary; review and pay again. |
| `409 CHECKOUT_NOT_READY` from verify | Bachs checkout id wasn't saved yet; the complete page retries automatically. |
| `409 ORDER_NOT_PAID` in Admin → Orders | Fulfilment beyond pending requires a verified paid payment. |
| `409 ORDER_FINAL` | Delivered/cancelled orders cannot change status. |
| Paid sandbox payment but order still pending | Check webhook delivery in Bachs dashboard and `payment_events` (`outcome`, `last_error`), or call `POST /api/bachs/verify` with the order's reference. |
| Local script can't find `BACHS_WEBHOOK_SECRET` | Export it in the shell or add it to `.env.local` (both scripts read env → `.env.local` → `.env`). |

---

## 10. File map

| File | Purpose |
| - | - |
| `supabase/migrations/20261226090000_delivery_zones_gifting.sql` | Idempotent migration + seed zones. |
| `src/lib/delivery.ts` | Canonical states, zone types/validation/serialisation, ETA labels, express availability. |
| `src/lib/deliveryRates.ts` | Zone lookup + `requireDeliveryQuote` (swap point for a courier rates API). |
| `src/lib/pricing.ts` | Single-source subtotal / discount / VAT / delivery / total maths. |
| `src/lib/checkoutRules.ts` | Pure shared validation rules (email, phone, lengths, token pattern). |
| `src/lib/checkout.ts` | Item parsing/merging, catalogue re-pricing, address/customer/gift parsing, quote payloads. |
| `src/lib/orderPayments.ts` | Payment/order matching, fulfilment, serialisation, timeline, statuses. |
| `src/lib/supabase.ts` | Zone CRUD, orders, payment events, attempt abandonment + sweep. |
| `src/app/api/checkout/quote/route.ts` | Read-only server quote. |
| `src/app/api/bachs/checkout/route.ts` | Server-priced order + Bachs session. |
| `src/app/api/bachs/verify/route.ts` | Browser-triggered verification. |
| `src/app/api/bachs/webhook/route.ts` | Signed webhook, dedupe, fulfilment. |
| `src/app/api/admin/delivery-zones/**` | Admin zone CRUD. |
| `src/app/api/cron/sweep-orders/route.ts` | Stale-pending sweep. |
| `src/app/api/orders/[id]/route.ts` | Admin order detail + fulfilment transitions. |
| `src/app/checkout/page.tsx` | 4-step checkout, gifting, quote UI, Bachs overlay. |
| `src/app/checkout/complete/page.tsx`, `src/app/order-confirmation/page.tsx`, `src/components/PrintableReceipt.tsx` | Post-payment verification, confirmation and priced receipt. |
| `src/app/admin/delivery/page.tsx` | Zone admin UI. |
| `src/app/admin/orders/page.tsx` | Order management, gated fulfilment, events, sweep, slip links. |
| `src/app/admin/orders/[id]/packing-slip/page.tsx` | No-price packing slip. |
| `src/store/checkoutStore.ts`, `src/store/newCartStore.ts` | Persisted checkout token/address and cart with server price sync. |
| `scripts/test-delivery-checkout.mjs` | Automated quote/tamper/validation + `--full` sandbox flow. |
| `scripts/test-bachs-webhook.mjs` | Signed/mis-signed webhook CLI for manual checks. |
| `vercel.json` | Daily cron for `/api/cron/sweep-orders`. |
