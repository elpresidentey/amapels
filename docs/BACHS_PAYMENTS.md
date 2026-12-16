# Bachs payments & checkout

Checkout is handled by [Bachs](https://bachs.io): our server creates a checkout
session, the customer pays in the Bachs overlay, and the server confirms the
payment before an order is marked paid.

## Flow

1. `POST /api/bachs/checkout` (browser → our server)
   - Re-prices the bag from the Supabase product catalogue (browser amounts are
     never trusted).
   - Creates a `pending` order so the payment can always be reconciled.
   - Creates a Bachs checkout session for the NGN total.
   - Returns `checkout_url` and `checkout_id` to the browser.
2. The checkout page opens the Bachs overlay (`Bachs.Checkout.open`).
3. On `checkout.completed`, the browser calls `POST /api/bachs/verify`.
   - The server fetches the session from Bachs.
   - It confirms status, amount and currency, marks the order paid, and sends
     the confirmation email.
4. Bachs also calls `POST /api/bachs/webhook` with the signed result
   (`checkout.completed`, `collection.succeeded`, `collection.failed`,
   `collection.underpaid`, `checkout.expired`).
   - The webhook is the source of truth and covers customers who close the tab.
   - Signature is verified against the raw body before anything is parsed.

Order fulfilment is single-shot: `markOrderPaid` only updates an order that is
not already paid, so the webhook and the browser verification can race safely
and the confirmation email is sent once.

## Environment variables

| Variable | Required | Notes |
| - | - | - |
| `BACHS_API_KEY` | yes | `sk_sandbox_...` for sandbox, `sk_live_...` for live. Server only. |
| `BACHS_WEBHOOK_SECRET` | yes in production | Signing secret from the webhook endpoint. |
| `BACHS_API_BASE_URL` | no | Override for testing; normally derived from the key prefix. |
| `NEXT_PUBLIC_SITE_URL` | recommended | Public HTTPS origin used for `success_url` / `cancel_url`. Localhost is not accepted by Bachs, so return URLs are omitted in local development. |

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
- Without a public URL, omit webhooks locally and rely on the browser
  verification (`/api/bachs/verify`). To exercise webhooks locally, use
  `bachs listen` or a tunnel to port 3000, then point the sandbox endpoint at
  the tunnel URL.
- `GET /api/health?check=bachs` reports whether Bachs is reachable and whether
  the key looks valid.

## Code map

| File | Purpose |
| - | - |
| `src/lib/bachs.ts` | Server API client + webhook signature verification. |
| `src/lib/bachsClient.ts` | Loads `bachs.js` and opens the overlay. |
| `src/app/api/bachs/checkout/route.ts` | Server pricing, pending order, session creation. |
| `src/app/api/bachs/verify/route.ts` | Server-side confirmation after payment. |
| `src/app/api/bachs/webhook/route.ts` | Signed webhook fulfilment. |
| `src/app/checkout/complete/page.tsx` | Landing page for hosted `success_url` returns. |
| `src/lib/orderPayments.ts` | Shared fulfilment: paid transition, email, newsletter. |
| `src/lib/pricing.ts` | Shared shipping/VAT/total maths. |
