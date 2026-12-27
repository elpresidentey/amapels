# Bachs payments & checkout

Checkout is handled by [Bachs](https://bachs.io): our server prices the bag and
delivery, creates a checkout session, the customer pays in the Bachs overlay,
and the server confirms the payment before an order is marked paid.

For delivery zones, gifting, fulfilment rules and the full test guide see
[`docs/DELIVERY_CHECKOUT.md`](./DELIVERY_CHECKOUT.md).

## Flow

1. **Quote** — the checkout page calls `POST /api/checkout/quote` with the bag
   and delivery state. The server re-prices from the product catalogue, finds
   the matching delivery zone and returns the available delivery options with
   fees, ETAs and totals. The browser only uses this for display.
2. **`POST /api/bachs/checkout`** (browser → our server)
   - Re-prices the bag from the Supabase product catalogue and the delivery fee
     from `delivery_zones` (browser amounts are never trusted; fake
     `price`/`subtotal`/`total` fields are ignored).
   - Rejects a tampered `expectedTotal` with `409 PRICE_CHANGED` plus fresh
     totals/quote, and states with no active zone with
     `422 NO_DELIVERY_ZONE`.
   - Validates customer, address (state, area, street, optional landmark),
     delivery option and gifting fields; stores a pending order snapshot with
     totals, zone/option/ETA, gift recipient, delivery fee and `checkout_token`.
   - Abandons older pending orders from the same browser `checkoutToken` so an
     edited address never leaves two live attempts.
   - Creates a Bachs checkout session for the server-computed NGN total.
   - Returns `checkoutId`, `checkoutUrl`, `orderNumber`, `reference`, `totals`
     and `delivery` to the browser.
3. The checkout page opens the Bachs overlay (`Bachs.Checkout.open`) and
   redirects to `/checkout/complete` on completion (`success_url` includes our
   `reference`).
4. **`POST /api/bachs/verify`** (browser on the complete page)
   - Accepts `{ checkoutId }` or `{ reference }` (resolves the stored
     `metadata.bachs_checkout_id`, returning `409 CHECKOUT_NOT_READY` until it
     exists).
   - Fetches the session from Bachs, confirms it is paid and that currency,
     amount and reference match the stored order, marks the order paid and
     sends the priced confirmation email. Polls/retries safely.
5. **`POST /api/bachs/webhook`** (Bachs → our server, source of truth)
   - Events: `checkout.completed`, `checkout.expired`, `collection.succeeded`,
     `collection.failed`, `collection.underpaid`.
   - Signature verified against the raw body before parsing; invalid
     signatures get `400`, missing secret gets `500`.
   - Every verified event is recorded in `payment_events` with a stable dedupe
     key (`bachs:evt:<event.id>` or `bachs:body:<sha256(rawBody)>`). Duplicate
     deliveries return `200 { received: true, duplicate: true }`.
   - Paid events check currency, amount and reference before fulfilling; a
     mismatch logs `outcome: "mismatch"` and leaves the order unpaid.
   - Failed/expired events mark a pending order `failed` but never downgrade a
     paid order; a late payment on an abandoned attempt still fulfils that
     order.

Order fulfilment is single-shot: `markOrderPaid` only updates an order that is
not already paid, so the webhook and browser verification can race safely and
the confirmation email is sent once. Only these server paths can set
`payment_status = 'paid'`; the admin order API rejects manual `paid` status.

## Environment variables

| Variable | Required | Notes |
| - | - | - |
| `BACHS_API_KEY` | yes | `sk_sandbox_...` for sandbox, `sk_live_...` for live. Server only. |
| `BACHS_WEBHOOK_SECRET` | yes | Signing secret from the webhook endpoint. Missing → webhook returns 500. |
| `BACHS_API_BASE_URL` | no | Override for testing; normally derived from the key prefix. |
| `NEXT_PUBLIC_SITE_URL` | recommended | Public HTTPS origin for `success_url` / `cancel_url` (`/checkout/complete?reference=...`, `/checkout`). Falls back to Vercel production URL env vars. Localhost is not accepted by Bachs, so return URLs are omitted in local development. |
| `CRON_SECRET` | recommended | Bearer token for `/api/cron/sweep-orders` (abandoned pending orders older than 24h or past session expiry). |

Put the values in `.env.local` for development and in the Vercel project for
production. Never prefix the secret key with `NEXT_PUBLIC_`.

## Bachs dashboard setup

1. Switch the dashboard to **Sandbox** and create an API key with the
   `payments:read` and `payments:write` scopes.
2. Developer Portal → **Webhooks** → **Add destination**:
   - URL: `https://amapelsng.com/api/bachs/webhook`
   - Events: `checkout.completed`, `checkout.expired`, `collection.succeeded`,
     `collection.failed`, `collection.underpaid`
3. Copy the endpoint signing secret into `BACHS_WEBHOOK_SECRET`.
4. Live mode is a key swap: repeat steps 1–3 in the live account and replace
   `BACHS_API_KEY` with the `sk_live_...` key. No application code changes.

## Testing

- Sandbox cards: any number succeeds except the documented failures
  (`4000 0000 0000 0002` declined, `...9995` insufficient funds,
  `...0069` expired).
- Automated:
  - `node scripts/test-delivery-checkout.mjs` — non-destructive quotes, tamper
    and validation checks (no orders created).
  - `node scripts/test-delivery-checkout.mjs --full` — sandbox orders, signed
    webhooks (paid, failed, duplicate, underpaid, wrong currency, wrong
    signature, late events), admin fulfilment and attempt isolation.
  - `node scripts/test-bachs-webhook.mjs --reference=AMP-... --amount=...`
    — send a single signed (or `--bad-signature`) event to a specific order.
- Without a public URL, omit webhooks locally and rely on the browser
  verification (`/api/bachs/verify`). To exercise real webhooks locally, use
  `bachs listen` or a tunnel to port 3000, then point the sandbox endpoint at
  the tunnel URL. For local webhook tests the script and server must share the
  same `BACHS_WEBHOOK_SECRET` (environment or `.env.local`).
- `GET /api/health?check=bachs` reports whether Bachs is reachable and whether
  the key looks valid.

## Code map

| File | Purpose |
| - | - |
| `src/lib/bachs.ts` | Server API client + webhook signature verification. |
| `src/lib/bachsClient.ts` | Loads `bachs.js` and opens the overlay. |
| `src/lib/checkout.ts` | Catalogue re-pricing, parsing, quote payloads. |
| `src/lib/deliveryRates.ts` | Zone-based delivery fee quotes. |
| `src/app/api/checkout/quote/route.ts` | Read-only server quote for the checkout UI. |
| `src/app/api/bachs/checkout/route.ts` | Server pricing, pending order snapshot, session creation. |
| `src/app/api/bachs/verify/route.ts` | Server-side confirmation after payment. |
| `src/app/api/bachs/webhook/route.ts` | Signed webhook, dedupe, fulfilment. |
| `src/app/checkout/page.tsx` | Four-step checkout + gifting + Bachs overlay. |
| `src/app/checkout/complete/page.tsx` | Landing page for hosted `success_url` returns. |
| `src/lib/orderPayments.ts` | Shared fulfilment: paid transition, email, newsletter. |
| `src/lib/pricing.ts` | Shared subtotal / discount / VAT / delivery / total maths. |
| `src/app/api/cron/sweep-orders/route.ts` | Abandoned checkout sweep (Vercel Cron / admin). |
