#!/usr/bin/env node
/**
 * Send a signed (or deliberately mis-signed) Bachs webhook to a running
 * AMAPELS server, to test fulfilment, dedupe, mismatch handling and signature
 * rejection without going through the hosted checkout UI.
 *
 * Signature format (matches src/lib/bachs.ts):
 *   X-Bachs-Signature-V2: t=<unix-seconds>,v1=<hex hmac-sha256(t + "." + rawBody)>
 *
 * Usage (PowerShell / bash):
 *   node scripts/test-bachs-webhook.mjs --reference=AMP-... --amount=12345.00
 *   node scripts/test-bachs-webhook.mjs --reference=AMP-... --amount=12345.00 --type=collection.failed
 *   node scripts/test-bachs-webhook.mjs --reference=AMP-... --amount=100 --event-id=evt_test_1 --twice
 *   node scripts/test-bachs-webhook.mjs --reference=AMP-... --amount=12345.00 --bad-signature
 *
 * Arguments:
 *   --reference=<AMP-...>        Our payment reference stored on the order.
 *   --checkout-id=<chk_...>      Bachs checkout id (looked up from order metadata).
 *   --order-id=<uuid>            Our order id (sent as metadata.order_id).
 *   --amount=<number>            Paid amount. Required for paid event types.
 *   --currency=NGN               Default NGN.
 *   --type=<event type>          checkout.completed (default), collection.succeeded,
 *                                collection.failed, collection.underpaid, checkout.expired.
 *   --payment-status=<value>     data.payment_status for checkout.completed (default paid).
 *   --status=<value>             data.status for collection.* (default SUCCEEDED for succeeded, FAILED otherwise).
 *   --event-id=<id>              data.id. Default evt_test_<uuid>. Pass --event-id= (empty) to
 *                                omit the id and exercise the raw-body-hash dedupe fallback.
 *   --twice                      Send the exact same request twice (second should be duplicate:true).
 *   --bad-signature              Send an invalid signature (server should answer 400).
 *   --timestamp=<unix-seconds>   Override the signature timestamp (for tolerance tests).
 *   --url=<base url>             Default TEST_BASE_URL / APP_URL / http://localhost:3000.
 *   --secret=<secret>            Signing secret. Default env BACHS_WEBHOOK_SECRET, then .env.local / .env.
 *   --base-url=<origin>          Alias for --url.
 *   --help
 *
 * Nothing secret is printed. Exits non-zero when the server response is not the
 * expected success for the chosen mode.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHmac, randomUUID } from 'node:crypto'

function loadEnvFile(filename) {
  const filePath = path.join(process.cwd(), filename)
  if (!fs.existsSync(filePath)) return {}
  const result = {}
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const index = line.indexOf('=')
    if (index <= 0) continue
    const key = line.slice(0, index).trim()
    let value = line.slice(index + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    result[key] = value
  }
  return result
}

function parseArgs(argv) {
  const args = { _: [] }
  for (const token of argv) {
    if (!token.startsWith('--')) {
      args._.push(token)
      continue
    }
    const body = token.slice(2)
    const index = body.indexOf('=')
    if (index === -1) args[body] = true
    else args[body.slice(0, index)] = body.slice(index + 1)
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  const source = fs.readFileSync(new URL(import.meta.url), 'utf8')
  const header = source.slice(source.indexOf('/**'), source.indexOf('*/') + 2)
  console.log(header.replace(/^\/\*\*|\*\/$/gm, '').replace(/^ \* ?/gm, ''))
  process.exit(0)
}

const env = {
  ...loadEnvFile('.env'),
  ...loadEnvFile('.env.local'),
  ...process.env,
}

const secret = String(
  args.secret || env.BACHS_WEBHOOK_SECRET || env.BACHS_SIGNING_SECRET || ''
).trim()
if (!secret) {
  console.error(
    'Missing webhook secret. Set BACHS_WEBHOOK_SECRET in the environment / .env.local or pass --secret=...'
  )
  process.exit(2)
}

const baseUrl = String(
  args['base-url'] || args.url || env.TEST_BASE_URL || env.APP_URL || 'http://localhost:3000'
).replace(/\/+$/, '')

const type = String(args.type || 'checkout.completed')
const paymentStatus = String(
  args['payment-status'] || (type === 'checkout.completed' ? 'paid' : '')
)
const collectionStatus = String(
  args.status ||
    (type === 'collection.succeeded'
      ? 'SUCCEEDED'
      : type === 'collection.underpaid'
        ? 'ACCEPTED'
        : type === 'checkout.expired'
          ? 'EXPIRED'
          : 'FAILED')
)
const currency = String(args.currency || 'NGN').toUpperCase()
const reference = args.reference ? String(args.reference) : ''
const checkoutId = args['checkout-id'] ? String(args['checkout-id']) : ''
const orderId = args['order-id'] ? String(args['order-id']) : ''

if (!reference && !checkoutId && !orderId) {
  console.error('Provide at least one of --reference=..., --checkout-id=... or --order-id=...')
  process.exit(2)
}

const paidTypes = new Set(['checkout.completed', 'collection.succeeded'])
const paidEvent = paidTypes.has(type) && (type !== 'checkout.completed' || ['paid', 'succeeded'].includes(paymentStatus))
if (paidEvent && (args.amount === undefined || args.amount === '')) {
  console.error(
    `--amount is required for paid event type "${type}" (the server compares it with the order total).`
  )
  process.exit(2)
}

// Undefined event id (--event-id=) exercises the body-hash dedupe fallback.
let eventId = `evt_test_${randomUUID()}`
if (Object.prototype.hasOwnProperty.call(args, 'event-id')) {
  eventId = args['event-id'] === true ? '' : String(args['event-id'])
}

const amount = args.amount === undefined ? undefined : String(args.amount)
const uniqueSuffix = randomUUID().slice(0, 12)

const event = {
  ...(eventId ? { id: eventId } : {}),
  type,
  created_at: new Date().toISOString(),
  data: {
    ...(checkoutId ? { checkout_id: checkoutId } : {}),
    ...(paymentStatus ? { payment_status: paymentStatus } : {}),
    status: collectionStatus,
    ...(amount !== undefined ? { amount } : {}),
    currency,
    ...(reference ? { reference } : {}),
    ...(orderId ? { metadata: { order_id: orderId } } : {}),
    charge: {
      id: `ch_${uniqueSuffix}`,
      payment_id: `pay_${uniqueSuffix}`,
      status: collectionStatus,
      ...(amount !== undefined ? { amount } : {}),
      currency,
    },
  },
}

const rawBody = JSON.stringify(event)
const timestamp = args.timestamp
  ? String(args.timestamp)
  : String(Math.floor(Date.now() / 1000))

const signature = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex')
const headerValue = args['bad-signature']
  ? `t=${timestamp},v1=${'0'.repeat(64)}`
  : `t=${timestamp},v1=${signature}`

async function sendOnce() {
  try {
    const response = await fetch(`${baseUrl}/api/bachs/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bachs-Signature-V2': headerValue,
      },
      body: rawBody,
    })
    const text = await response.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      // Non-JSON response body.
    }
    return { status: response.status, json, text }
  } catch (error) {
    return {
      status: 0,
      json: null,
      text: error instanceof Error ? error.message : String(error),
    }
  }
}

console.log(`POST ${baseUrl}/api/bachs/webhook`)
console.log(
  `Event: type=${type}${eventId ? ` id=${eventId}` : ' id=(omitted: body-hash dedupe)'} ` +
    `reference=${reference || '(none)'} checkout_id=${checkoutId || '(none)'} order_id=${orderId || '(none)'} ` +
    `amount=${amount ?? '(none)'} currency=${currency} mode=${args['bad-signature'] ? 'BAD SIGNATURE' : 'signed'}`
)

const first = await sendOnce()
console.log(`Response 1: HTTP ${first.status} ${first.text}`)

let second = null
if (args.twice) {
  second = await sendOnce()
  console.log(`Response 2: HTTP ${second.status} ${second.text}`)
}

let failed = false
if (args['bad-signature']) {
  if (first.status !== 400) {
    console.error('Expected HTTP 400 for an invalid signature.')
    failed = true
  }
} else if (first.status !== 200) {
  console.error('Expected HTTP 200 for a valid signed webhook.')
  failed = true
}
if (args.twice && !args['bad-signature']) {
  if (!second || second.status !== 200 || second.json?.duplicate !== true) {
    console.error('Expected the second identical delivery to return HTTP 200 with { duplicate: true }.')
    failed = true
  }
}

// Use exitCode (not process.exit) so Node closes its HTTP sockets cleanly on
// Windows instead of tripping a libuv assertion during abrupt termination.
process.exitCode = failed ? 1 : 0
