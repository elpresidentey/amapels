#!/usr/bin/env node
/**
 * End-to-end verification for zoned delivery, server-side pricing, gifting,
 * webhook fulfilment and admin order management.
 *
 * Run against a locally running dev server (default) or a deployed sandbox:
 *
 *   npm run dev                                  # terminal 1
 *   node scripts/test-delivery-checkout.mjs      # terminal 2 (quotes + tamper checks)
 *   node scripts/test-delivery-checkout.mjs --full
 *
 * What it covers:
 *
 *   Default (never creates orders):
 *     - quotes for up to four zones; fees, ETAs, VAT and totals match the
 *       zone configuration from Admin → Delivery
 *     - browser-supplied item prices / totals are ignored (fake price 0.01)
 *     - tampered `expectedTotal` is rejected with 409 PRICE_CHANGED and the
 *       server total, without creating an order
 *     - gift validation (missing recipient / bad phone / note too long)
 *     - uncovered state returns 422 NO_DELIVERY_ZONE (quote + checkout)
 *     - admin routes reject unauthenticated callers; duplicate active-zone
 *       states are rejected with 409 STATE_CONFLICT
 *     - invalid webhook signatures are rejected with 400
 *
 *   --full (creates sandbox orders through /api/bachs/checkout):
 *     - creates a pending order with gifting and checks the stored snapshot
 *       (recipient, gift note, zone, option, ETA, area, landmark, totals)
 *     - failed-payment webhook marks the order failed, not paid; admin cannot
 *       pack/ship/deliver unpaid orders (409 ORDER_NOT_PAID), can still cancel
 *     - duplicate deliveries return 200 { duplicate: true } (event id and
 *       raw-body fallback)
 *     - underpaid / wrong-currency webhooks leave the order unpaid (outcome
 *       "mismatch"); a valid paid webhook fulfils it once; a late failure
 *       never downgrades a paid order
 *     - admin fulfilment packed → shipped → delivered with tracking + notes;
 *       delivered/cancelled are final (409 ORDER_FINAL)
 *     - a new checkout with the same browser token abandons the older pending
 *       attempt; a late payment on that abandoned session still fulfils it
 *     - cron sweep endpoint rejects anonymous callers and works for admins
 *     - customer tracking endpoint returns the delivered order
 *
 * Full mode notes:
 *   - Requires BACHS_WEBHOOK_SECRET (env or .env.local/.env) and a sandbox
 *     BACHS_API_KEY on the server.
 *   - Paid orders trigger the real order-confirmation email. Use --email=...
 *     to choose the recipient (default is a plus-alias of the store inbox).
 *   - If no state is currently uncovered, --full temporarily removes ONE state
 *     from a zone to verify 422 NO_DELIVERY_ZONE and restores it afterwards
 *     (also attempted in a finally block).
 *
 * Options:
 *   --base-url=<origin>   Default TEST_BASE_URL / APP_URL / http://localhost:3000.
 *   --full                Run sandbox order/webhook/admin scenarios.
 *   --email=<address>     Customer email for created orders.
 *   --help
 *
 * Env (loaded from the environment, then .env.local, then .env):
 *   ADMIN_EMAIL, ADMIN_PASSWORD, BACHS_WEBHOOK_SECRET, CRON_SECRET (optional).
 *   Nothing secret is printed.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHmac, randomUUID } from 'node:crypto'

// ---------------------------------------------------------------------------
// Args + env
// ---------------------------------------------------------------------------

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

const BASE_URL = String(
  args['base-url'] || env.TEST_BASE_URL || env.APP_URL || 'http://localhost:3000'
).replace(/\/+$/, '')
const FULL = Boolean(args.full)
const TEST_EMAIL = String(args.email || env.TEST_ORDER_EMAIL || 'amapelsng+checkout-qa@gmail.com')
const WEBHOOK_SECRET = String(env.BACHS_WEBHOOK_SECRET || '').trim()
const RUN_TAG = Date.now().toString(36)

// ---------------------------------------------------------------------------
// Small reporting helpers
// ---------------------------------------------------------------------------

let passed = 0
let failed = 0
let skipped = 0
const failures = []
const createdOrders = []

function ok(name, condition, detail = '') {
  if (condition) {
    passed++
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`)
    return true
  }
  failed++
  failures.push({ name, detail })
  console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`)
  return false
}

function skip(name, reason) {
  skipped++
  console.log(`  SKIP  ${name}${reason ? ` — ${reason}` : ''}`)
}

function section(title) {
  console.log(`\n== ${title} ==`)
}

function info(message) {
  console.log(`        ${message}`)
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100
}

function parsePriceNumber(value) {
  if (typeof value === 'number') return value
  const cleaned = String(value ?? '').replace(/[^0-9.]/g, '')
  return cleaned ? Number(cleaned) : NaN
}

function formatNaira(value) {
  return `₦${Number(value).toLocaleString('en-NG')}`
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

async function api(method, pathname, { body, headers } = {}) {
  let response
  try {
    response = await fetch(`${BASE_URL}${pathname}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(headers || {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    })
  } catch (error) {
    throw new Error(
      `Could not reach ${BASE_URL}${pathname} (${error instanceof Error ? error.message : String(error)}). ` +
        'Is the server running? Start it with "npm run dev" or pass --base-url=...'
    )
  }
  const text = await response.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    // HTML/plain response (e.g. error page).
  }
  return { status: response.status, ok: response.ok, json, text, headers: response.headers }
}

function cookieFrom(response) {
  const list =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean)
  return list.map((entry) => entry.split(';')[0]).join('; ')
}

// ---------------------------------------------------------------------------
// Webhook helpers (same signing scheme as src/lib/bachs.ts)
// ---------------------------------------------------------------------------

function buildWebhookEvent({
  type,
  eventId,
  reference,
  checkoutId,
  orderId,
  amount,
  currency = 'NGN',
  paymentStatus,
  status,
}) {
  const isPaidEvent = type === 'checkout.completed' || type === 'collection.succeeded'
  const resolvedPaymentStatus =
    paymentStatus || (type === 'checkout.completed' ? 'paid' : undefined)
  const resolvedStatus =
    status ||
    (type === 'collection.succeeded'
      ? 'SUCCEEDED'
      : type === 'collection.underpaid'
        ? 'ACCEPTED'
        : type === 'checkout.expired'
          ? 'EXPIRED'
          : 'FAILED')
  const amountString =
    typeof amount === 'number' ? amount.toFixed(2) : amount === undefined ? undefined : String(amount)
  const suffix = randomUUID().slice(0, 12)

  return {
    ...(eventId ? { id: eventId } : {}),
    type,
    created_at: new Date().toISOString(),
    data: {
      ...(checkoutId ? { checkout_id: checkoutId } : {}),
      ...(resolvedPaymentStatus ? { payment_status: resolvedPaymentStatus } : {}),
      status: resolvedStatus,
      ...(amountString !== undefined ? { amount: amountString } : {}),
      currency,
      reference,
      metadata: { order_id: orderId },
      charge: {
        id: `ch_qa_${suffix}`,
        payment_id: `pay_qa_${suffix}`,
        status: resolvedStatus,
        ...(amountString !== undefined ? { amount: amountString } : {}),
        currency,
      },
    },
    // `isPaidEvent` is only used by callers to decide whether amount is required.
    ...(isPaidEvent ? {} : {}),
  }
}

async function sendWebhookEvent(event, { secret = WEBHOOK_SECRET, badSignature = false } = {}) {
  const rawBody = JSON.stringify(event)
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex')
  const response = await fetch(`${BASE_URL}/api/bachs/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Bachs-Signature-V2': badSignature
        ? `t=${timestamp},v1=${'0'.repeat(64)}`
        : `t=${timestamp},v1=${signature}`,
    },
    body: rawBody,
  }).catch((error) => {
    throw new Error(`Could not reach webhook endpoint: ${error.message}`)
  })
  const text = await response.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    // Non-JSON response.
  }
  return { status: response.status, json, text }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

let adminHeaders = {}
let pendingZoneRestore = null

async function restoreZoneIfNeeded() {
  if (!pendingZoneRestore) return true
  const { zoneId, body, label } = pendingZoneRestore
  pendingZoneRestore = null
  const result = await api('PATCH', `/api/admin/delivery-zones/${zoneId}`, {
    headers: adminHeaders,
    body,
  })
  ok(`Restored delivery zone after temporary change (${label})`, result.status === 200, `HTTP ${result.status}`)
  return result.status === 200
}

function checkoutBody({
  state,
  expectedTotal,
  option = 'standard',
  token = `chk_qa_${randomUUID()}`,
  gift = null,
  fake = false,
  email = TEST_EMAIL,
}) {
  const body = {
    customer: { name: 'QA Checkout Tester', email, phone: '08031234567' },
    shippingAddress: {
      street: '12B Ademola Adetokunbo Crescent',
      area: 'Wuse II',
      landmark: 'Near Silverbird Cinema',
      state,
      postalCode: '900211',
      country: 'Nigeria',
    },
    recipient: gift?.recipient || null,
    isGift: Boolean(gift),
    giftNote: gift?.giftNote || '',
    items: [
      {
        productId: TEST_PRODUCT_ID,
        quantity: 1,
        ...(fake
          ? { price: 0.01, name: 'Browser fake item', subtotal: 0.01, total: 0.01 }
          : {}),
      },
    ],
    deliveryOption: option,
    marketingOptIn: false,
    checkoutToken: token,
  }
  if (expectedTotal !== undefined) body.expectedTotal = expectedTotal
  if (fake) {
    body.subtotal = 0.01
    body.total = 0.01
    body.shippingCost = 0
    body.deliveryFee = 0
    body.tax = 0
  }
  return body
}

let TEST_PRODUCT_ID = ''
let TEST_PRODUCT_UNIT_PRICE = 0

async function main() {
  section('Preflight')
  const loginRes = await api('POST', '/api/admin/login', {
    body: { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD },
  })
  if (!loginRes.ok) {
    throw new Error(
      `Admin login failed (HTTP ${loginRes.status}). Check ADMIN_EMAIL / ADMIN_PASSWORD in .env.local or .env.`
    )
  }
  adminHeaders = { cookie: cookieFrom(loginRes) }
  info(`Server: ${BASE_URL}`)

  const productsRes = await api('GET', '/api/products')
  if (!productsRes.ok) {
    throw new Error(
      `Could not load /api/products (HTTP ${productsRes.status}). Check the server logs and Supabase connection.`
    )
  }
  const productList = Array.isArray(productsRes.json?.data) ? productsRes.json.data : []
  const product = productList.find((candidate) => {
    if (!candidate || candidate.available === false) return false
    const stock = candidate.stock
    if (stock !== null && stock !== undefined && Number(stock) < 1) return false
    return parsePriceNumber(candidate.price) > 0
  })
  if (!product || !product._id) {
    throw new Error('No in-stock product found in /api/products. Add stock to a product and retry.')
  }
  TEST_PRODUCT_ID = product._id
  TEST_PRODUCT_UNIT_PRICE = parsePriceNumber(product.price)
  info(`Test product: ${product.name} (#${product._id})`)

  const zonesRes = await api('GET', '/api/admin/delivery-zones', { headers: adminHeaders })
  if (!zonesRes.ok) {
    const hint =
      zonesRes.status === 500
        ? ' Has supabase/migrations/20261226090000_delivery_zones_gifting.sql been applied in the Supabase SQL editor?'
        : ''
    throw new Error(
      `Could not load /api/admin/delivery-zones (HTTP ${zonesRes.status}).${hint} ${
        zonesRes.json?.error || ''
      }`
    )
  }
  const zones = Array.isArray(zonesRes.json?.zones) ? zonesRes.json.zones : []
  const uncoveredStates = Array.isArray(zonesRes.json?.uncoveredStates)
    ? zonesRes.json.uncoveredStates
    : []
  if (zones.length === 0) {
    throw new Error(
      'No delivery zones found. Apply the delivery migration or create zones in Admin → Delivery first.'
    )
  }
  const activeZones = zones
    .filter((zone) => zone.isActive !== false && Array.isArray(zone.states) && zone.states.length > 0)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
  if (activeZones.length === 0) {
    throw new Error('No ACTIVE delivery zones found. Activate at least one zone in Admin → Delivery.')
  }
  info(
    `Zones: ${zones.length} total, ${activeZones.length} active, ${uncoveredStates.length} uncovered state(s)`
  )

  // -------------------------------------------------------------------------
  // 1. Quotes per zone
  // -------------------------------------------------------------------------
  section('Server quotes by zone (fees, ETAs, VAT)')

  const quoteCache = new Map()
  async function fetchQuote(state) {
    const payload = {
      state,
      items: [
        {
          productId: TEST_PRODUCT_ID,
          quantity: 1,
          // Browser-supplied prices must be ignored by the server.
          price: 0.01,
          name: 'Browser fake item',
          subtotal: 0.01,
          total: 0.01,
        },
      ],
    }
    return api('POST', '/api/checkout/quote', { body: payload })
  }

  const zoneSummaries = []
  const preferredStates = ['FCT - Abuja', 'Lagos', 'Rivers', 'Borno']
  const chosenZones = activeZones.slice(0, 4)

  for (const zone of chosenZones) {
    const state =
      preferredStates.find((candidate) => zone.states.includes(candidate)) || zone.states[0]
    const quoteRes = await fetchQuote(state)
    if (!ok(`Quote ${state} (${zone.name}) responds 200`, quoteRes.status === 200, `HTTP ${quoteRes.status}`)) {
      continue
    }
    const quote = quoteRes.json
    quoteCache.set(zone.id, { state, zone, quote })

    ok(
      `Quote ${state} matches zone "${zone.name}"`,
      quote.zone?.id === zone.id && quote.zone?.name === zone.name && quote.state === state,
      `zone=${quote.zone?.name}`
    )

    const item = quote.items?.[0]
    const unitPrice = Number(item?.price)
    const serverSubtotal = round2(unitPrice * 1)
    const expectedTax = Math.round(serverSubtotal * 0.075)

    ok(
      `Fake browser item price ignored for ${state}`,
      Array.isArray(quote.items) &&
        quote.items.length === 1 &&
        unitPrice === TEST_PRODUCT_UNIT_PRICE &&
        unitPrice !== 0.01,
      `server unit price ${formatNaira(unitPrice)}`
    )
    ok(
      `Item pricing + VAT correct for ${state}`,
      quote.pricing?.subtotal === serverSubtotal &&
        quote.pricing?.discount === 0 &&
        quote.pricing?.tax === expectedTax &&
        quote.pricing?.shipping === 0 &&
        quote.pricing?.total === round2(serverSubtotal + expectedTax),
      `subtotal ${formatNaira(serverSubtotal)}, VAT ${formatNaira(expectedTax)}`
    )

    const options = Array.isArray(quote.options) ? quote.options : []
    const standard = options.find((option) => option.code === 'standard')
    const express = options.find((option) => option.code === 'express')

    ok(
      `Standard option for ${state} uses zone fee + ETA`,
      Boolean(standard) &&
        standard.fee === Number(zone.standardFee) &&
        standard.etaMinDays === Number(zone.standardMinDays) &&
        standard.etaMaxDays === Number(zone.standardMaxDays) &&
        standard.totals?.shipping === Number(zone.standardFee) &&
        standard.totals?.tax === expectedTax &&
        standard.totals?.total === round2(serverSubtotal + Number(zone.standardFee) + expectedTax),
      standard
        ? `fee ${formatNaira(standard.fee)}, ETA ${standard.etaMinDays}–${standard.etaMaxDays} days, total ${formatNaira(standard.totals.total)}`
        : 'missing'
    )
    ok(
      `VAT is not charged on delivery for ${state}`,
      Boolean(standard) &&
        standard.totals?.tax === quote.pricing?.tax &&
        standard.totals?.total === round2(quote.pricing.total + standard.fee),
      'tax stays at 7.5% of items only'
    )

    if (zone.expressEnabled) {
      ok(
        `Express option for ${state} uses zone fee + ETA`,
        Boolean(express) &&
          express.fee === Number(zone.expressFee) &&
          express.etaMinDays === Number(zone.expressMinDays) &&
          express.etaMaxDays === Number(zone.expressMaxDays) &&
          express.totals?.shipping === Number(zone.expressFee) &&
          express.totals?.tax === expectedTax &&
          express.totals?.total === round2(
            serverSubtotal + Number(zone.expressFee) + expectedTax
          ),
        express
          ? `fee ${formatNaira(express.fee)}, ETA ${express.etaMinDays}–${express.etaMaxDays} days, total ${formatNaira(express.totals.total)}`
          : 'missing'
      )
    } else {
      ok(
        `Express not offered for ${state} when disabled on its zone`,
        !express,
        'expressEnabled=false'
      )
    }

    zoneSummaries.push({
      zone,
      state,
      quote,
      unitPrice,
      subtotal: serverSubtotal,
      tax: expectedTax,
      standard,
      express,
    })
  }

  if (zoneSummaries.length >= 2) {
    const fees = new Set(zoneSummaries.map((entry) => Number(entry.zone.standardFee)))
    if (fees.size > 1) {
      const totals = new Set(
        zoneSummaries.map((entry) => entry.standard?.totals?.total).filter((v) => v != null)
      )
      ok(
        'Different zones charge different totals for the same bag',
        totals.size > 1,
        zoneSummaries
          .map(
            (entry) =>
              `${entry.state}: ${formatNaira(entry.standard?.totals?.total ?? 0)} (fee ${formatNaira(
                entry.zone.standardFee
              )})`
          )
          .join(' | ')
      )
    } else {
      skip(
        'Different zones charge different totals',
        'all sampled zones currently have the same standard fee'
      )
    }
  } else {
    skip('Different zones charge different totals', 'fewer than two zones returned quotes')
  }

  if (zoneSummaries.length === 0) {
    throw new Error('No zone quotes succeeded; cannot continue.')
  }

  // -------------------------------------------------------------------------
  // 2. Tampered totals + fake browser prices on checkout
  // -------------------------------------------------------------------------
  section('Tampered browser totals rejected (no orders created)')

  const primary = zoneSummaries[0]
  const standardOption = primary.standard
  if (!standardOption) throw new Error('Primary zone has no standard option.')

  const beforeOrders = await api('GET', '/api/orders?limit=1', { headers: adminHeaders })
  const beforeTotal = beforeOrders.json?.pagination?.total

  const tamperedLow = await api('POST', '/api/bachs/checkout', {
    body: checkoutBody({
      state: primary.state,
      option: 'standard',
      expectedTotal: 1,
      fake: true,
    }),
  })
  ok(
    'Fake prices + expectedTotal=1 rejected with 409 PRICE_CHANGED',
    tamperedLow.status === 409 && tamperedLow.json?.code === 'PRICE_CHANGED',
    `HTTP ${tamperedLow.status} ${tamperedLow.json?.code || ''}`
  )
  ok(
    'PRICE_CHANGED response carries the server-computed total',
    tamperedLow.json?.totals?.total === standardOption.totals.total &&
      tamperedLow.json?.totals?.subtotal === primary.subtotal &&
      tamperedLow.json?.totals?.shipping === standardOption.fee &&
      tamperedLow.json?.items?.[0]?.price === primary.unitPrice,
    `server total ${formatNaira(tamperedLow.json?.totals?.total ?? 0)}`
  )

  const tamperedDiscount = await api('POST', '/api/bachs/checkout', {
    body: checkoutBody({
      state: primary.state,
      option: 'standard',
      expectedTotal: round2(standardOption.totals.total - 100),
      fake: true,
    }),
  })
  ok(
    'Tampered expectedTotal (₦100 less) rejected with 409 PRICE_CHANGED',
    tamperedDiscount.status === 409 && tamperedDiscount.json?.code === 'PRICE_CHANGED',
    `HTTP ${tamperedDiscount.status}`
  )

  // -------------------------------------------------------------------------
  // 3. Validation does not create orders
  // -------------------------------------------------------------------------
  section('Checkout validation (no orders created)')

  const missingRecipient = await api('POST', '/api/bachs/checkout', {
    body: checkoutBody({
      state: primary.state,
      expectedTotal: standardOption.totals.total,
      gift: { recipient: null, giftNote: 'Happy birthday' },
    }),
  })
  ok(
    'Gift without recipient name/phone rejected with 400',
    missingRecipient.status === 400 &&
      missingRecipient.json?.code === 'INVALID_CHECKOUT' &&
      JSON.stringify(missingRecipient.json?.details || []).toLowerCase().includes('recipient'),
    `HTTP ${missingRecipient.status}`
  )

  const badPhone = await api('POST', '/api/bachs/checkout', {
    body: checkoutBody({
      state: primary.state,
      expectedTotal: standardOption.totals.total,
      gift: { recipient: { name: 'Chidi Okeke', phone: '12345' } },
    }),
  })
  ok(
    'Gift with invalid recipient phone rejected with 400',
    badPhone.status === 400 && badPhone.json?.code === 'INVALID_CHECKOUT',
    `HTTP ${badPhone.status}`
  )

  const longNote = await api('POST', '/api/bachs/checkout', {
    body: checkoutBody({
      state: primary.state,
      expectedTotal: standardOption.totals.total,
      gift: {
        recipient: { name: 'Chidi Okeke', phone: '08031234567' },
        giftNote: 'x'.repeat(301),
      },
    }),
  })
  ok(
    'Gift note longer than 300 characters rejected with 400',
    longNote.status === 400 &&
      JSON.stringify(longNote.json?.details || []).includes('300'),
    `HTTP ${longNote.status}`
  )

  const badOption = await api('POST', '/api/bachs/checkout', {
    body: checkoutBody({
      state: primary.state,
      option: 'drone',
      expectedTotal: standardOption.totals.total,
    }),
  })
  ok(
    'Unknown delivery option rejected with 400 INVALID_DELIVERY_OPTION',
    badOption.status === 400 && badOption.json?.code === 'INVALID_DELIVERY_OPTION',
    `HTTP ${badOption.status}`
  )

  const noExpressZone = zoneSummaries.find((entry) => !entry.zone.expressEnabled)
  if (noExpressZone) {
    const express = await api('POST', '/api/bachs/checkout', {
      body: checkoutBody({
        state: noExpressZone.state,
        option: 'express',
        expectedTotal: noExpressZone.standard.totals.total,
      }),
    })
    ok(
      'Express option unavailable on a zone without express is rejected (422 OPTION_UNAVAILABLE)',
      express.status === 422 && express.json?.code === 'OPTION_UNAVAILABLE',
      `${noExpressZone.state}: HTTP ${express.status}`
    )
  } else {
    skip(
      'Express unavailable on a zone without express',
      'every active zone currently offers express'
    )
  }

  const publicOrder = await api('POST', '/api/orders', {
    body: {
      customerName: 'Fake',
      customerEmail: 'fake@example.com',
      customerPhone: '08031234567',
      items: [{ productId: TEST_PRODUCT_ID, name: 'x', price: 1, quantity: 1 }],
      shippingAddress: { street: 'x', city: 'x', state: 'Lagos', country: 'Nigeria' },
      subtotal: 1,
      total: 1,
    },
  })
  ok(
    'Public POST /api/orders is locked (401)',
    publicOrder.status === 401,
    `HTTP ${publicOrder.status}`
  )

  const anonOrders = await api('GET', '/api/orders')
  ok('GET /api/orders requires admin (401)', anonOrders.status === 401, `HTTP ${anonOrders.status}`)

  const anonZones = await api('GET', '/api/admin/delivery-zones')
  ok(
    'GET /api/admin/delivery-zones requires admin (401)',
    anonZones.status === 401,
    `HTTP ${anonZones.status}`
  )

  const verifyMissing = await api('POST', '/api/bachs/verify', { body: {} })
  ok(
    'POST /api/bachs/verify without id/reference returns 400',
    verifyMissing.status === 400,
    `HTTP ${verifyMissing.status}`
  )

  const verifyUnknown = await api('POST', '/api/bachs/verify', {
    body: { reference: `AMP-NO-SUCH-${RUN_TAG}` },
  })
  ok(
    'POST /api/bachs/verify with unknown reference returns 404',
    verifyUnknown.status === 404,
    `HTTP ${verifyUnknown.status}`
  )

  const afterInvalid = await api('GET', '/api/orders?limit=1', { headers: adminHeaders })
  const afterInvalidTotal = afterInvalid.json?.pagination?.total
  ok(
    'Tampered/invalid checkout attempts created no orders',
    beforeTotal === afterInvalidTotal,
    `orders before=${beforeTotal}, after=${afterInvalidTotal}`
  )

  // -------------------------------------------------------------------------
  // 4. Admin zone conflict + uncovered state
  // -------------------------------------------------------------------------
  section('Delivery zone protection + uncovered state')

  const conflictState = primary.zone.states[0]
  const conflictRes = await api('POST', '/api/admin/delivery-zones', {
    headers: adminHeaders,
    body: {
      name: `QA conflict zone ${RUN_TAG}`,
      states: [conflictState],
      standardFee: 1000,
      expressFee: 2000,
      standardMinDays: 1,
      standardMaxDays: 2,
      expressMinDays: 0,
      expressMaxDays: 1,
      expressEnabled: true,
      isActive: true,
      sortOrder: 99,
    },
  })
  ok(
    `Active state conflict rejected with 409 STATE_CONFLICT (${conflictState})`,
    conflictRes.status === 409 && conflictRes.json?.code === 'STATE_CONFLICT',
    `HTTP ${conflictRes.status}`
  )

  async function checkNoZoneState(state) {
    const q = await fetchQuote(state)
    ok(
      `Quote for uncovered ${state} returns 422 NO_DELIVERY_ZONE`,
      q.status === 422 && q.json?.code === 'NO_DELIVERY_ZONE',
      `HTTP ${q.status} ${q.json?.code || ''}`
    )
    const co = await api('POST', '/api/bachs/checkout', {
      body: checkoutBody({
        state,
        option: 'standard',
        expectedTotal: 10,
        fake: true,
      }),
    })
    ok(
      `Checkout for uncovered ${state} is blocked with 422 NO_DELIVERY_ZONE`,
      co.status === 422 && co.json?.code === 'NO_DELIVERY_ZONE',
      `HTTP ${co.status} ${co.json?.code || ''}`
    )
  }

  if (uncoveredStates.length > 0) {
    await checkNoZoneState(uncoveredStates[0])
    info(`Uncovered states: ${uncoveredStates.join(', ')}`)
  } else if (FULL) {
    const targetZone = [...activeZones].sort((a, b) => b.states.length - a.states.length)[0]
    if (targetZone.states.length > 1) {
      const removedState = targetZone.states[targetZone.states.length - 1]
      info(
        `Temporarily removing ${removedState} from "${targetZone.name}" to test checkout blocking…`
      )
      const patch = await api('PATCH', `/api/admin/delivery-zones/${targetZone.id}`, {
        headers: adminHeaders,
        body: { states: targetZone.states.slice(0, -1) },
      })
      if (!ok('Temporarily remove one state from a zone', patch.status === 200, `HTTP ${patch.status}`)) {
        pendingZoneRestore = null
      } else {
        pendingZoneRestore = {
          zoneId: targetZone.id,
          body: { states: targetZone.states },
          label: `restore ${removedState} to ${targetZone.name}`,
        }
        try {
          await checkNoZoneState(removedState)
        } finally {
          await restoreZoneIfNeeded()
        }
      }
    } else {
      const removedState = targetZone.states[0]
      info(`Temporarily deactivating "${targetZone.name}" to test checkout blocking…`)
      const patch = await api('PATCH', `/api/admin/delivery-zones/${targetZone.id}`, {
        headers: adminHeaders,
        body: { isActive: false },
      })
      if (!ok('Temporarily deactivate one zone', patch.status === 200, `HTTP ${patch.status}`)) {
        pendingZoneRestore = null
      } else {
        pendingZoneRestore = {
          zoneId: targetZone.id,
          body: { isActive: true },
          label: `reactivate ${targetZone.name}`,
        }
        try {
          await checkNoZoneState(removedState)
        } finally {
          await restoreZoneIfNeeded()
        }
      }
    }
  } else {
    skip(
      'No-zone checkout blocking (422 NO_DELIVERY_ZONE)',
      'all states are covered. Leave one state unassigned in Admin → Delivery, or run with --full to temporarily remove one state and restore it'
    )
  }

  // -------------------------------------------------------------------------
  // 5. Invalid webhook signature
  // -------------------------------------------------------------------------
  section('Webhook signature verification')

  const badSig = await sendWebhookEvent(
    buildWebhookEvent({
      type: 'collection.failed',
      eventId: `evt_qa_${RUN_TAG}_badsig`,
      reference: `AMP-NO-SUCH-${RUN_TAG}`,
      amount: 100,
    }),
    { badSignature: true, secret: WEBHOOK_SECRET || 'not-the-secret' }
  )
  ok(
    'Webhook with an invalid signature rejected with 400',
    badSig.status === 400,
    `HTTP ${badSig.status}${badSig.status === 500 ? ' (is BACHS_WEBHOOK_SECRET configured on the server?)' : ''}`
  )
  if (badSig.status === 500) {
    info('Server returned 500: BACHS_WEBHOOK_SECRET is likely missing from the server environment.')
  }

  // -------------------------------------------------------------------------
  // 6. Full mode: sandbox orders, webhooks, admin transitions
  // -------------------------------------------------------------------------
  if (!FULL) {
    info('Non-full run finished. Re-run with --full to exercise sandbox orders, webhooks and admin fulfilment.')
    return
  }

  section('Full flow: sandbox orders, webhooks, admin fulfilment')
  if (!WEBHOOK_SECRET) {
    throw new Error(
      'Full mode needs the webhook signing secret. Set BACHS_WEBHOOK_SECRET in .env.local / .env or the environment (same value as the server).'
    )
  }
  info(`Order confirmation emails (on paid webhooks) go to: ${TEST_EMAIL}`)

  async function findOrderByReference(reference) {
    for (let page = 1; page <= 5; page++) {
      const res = await api('GET', `/api/orders?limit=100&page=${page}`, {
        headers: adminHeaders,
      })
      if (!res.ok) return null
      const match = (res.json?.orders || []).find((order) => order.paymentReference === reference)
      if (match) return match
      const total = res.json?.pagination?.total || 0
      if (page * 100 >= total) break
    }
    return null
  }

  async function getOrderDetail(id) {
    const res = await api('GET', `/api/orders/${id}`, { headers: adminHeaders })
    return {
      status: res.status,
      order: res.json?.order || null,
      paymentEvents: Array.isArray(res.json?.paymentEvents) ? res.json.paymentEvents : [],
    }
  }

  async function updateOrder(id, body) {
    return api('PUT', `/api/orders/${id}`, { headers: adminHeaders, body })
  }

  async function createPendingCheckout({ state, optionCode, token, gift, label, email }) {
    const quoteRes = await fetchQuote(state)
    if (!quoteRes.ok) {
      ok(`${label}: quote available`, false, `HTTP ${quoteRes.status} ${quoteRes.json?.error || ''}`)
      return null
    }
    const quote = quoteRes.json
    const option =
      quote.options.find((candidate) => candidate.code === optionCode) || quote.options[0]
    const res = await api('POST', '/api/bachs/checkout', {
      body: checkoutBody({
        state,
        option: option.code,
        expectedTotal: option.totals.total,
        token: token || `chk_qa_${randomUUID()}`,
        gift: gift || null,
        email: email || TEST_EMAIL,
        fake: false,
      }),
    })
    const errorHint =
      res.status === 502
        ? ' — Bachs session creation failed. Check BACHS_API_KEY and network access to Bachs (sandbox keys use sandbox-api.bachs.io).'
        : res.status === 500
          ? ' — payments may not be configured (BACHS_API_KEY missing/invalid prefix).'
          : ''
    if (
      !ok(
        `${label}: checkout session created`,
        res.status === 200 && res.json?.success === true && Boolean(res.json?.checkoutId) && Boolean(res.json?.reference),
        `HTTP ${res.status}${res.json?.error ? ` ${res.json.error}` : ''}${errorHint}`
      )
    ) {
      return null
    }
    const data = res.json
    ok(
      `${label}: server totals + delivery snapshot returned`,
      data.totals?.total === option.totals.total &&
        data.totals?.shipping === option.fee &&
        data.delivery?.zoneId === quote.zone?.id &&
        data.delivery?.option === option.code,
      `${option.label} fee ${formatNaira(option.fee)}, total ${formatNaira(data.totals?.total ?? 0)}`
    )
    const order = await findOrderByReference(data.reference)
    if (!ok(`${label}: pending order stored (${data.orderNumber})`, Boolean(order), data.reference)) {
      return null
    }
    createdOrders.push({ label, orderNumber: data.orderNumber, reference: data.reference, id: order._id })
    return { data, option, quote, order, reference: data.reference, email: email || TEST_EMAIL }
  }

  // ---- Scenario A: gift order, failed webhook, unpaid gating, cancel ------
  info('\n-- Scenario A: gifting + failed payment + unpaid gating --')

  const orderA = await createPendingCheckout({
    state: primary.state,
    optionCode: 'standard',
    token: `chk_qa_${RUN_TAG}_a`,
    gift: {
      recipient: { name: 'Chidi Okeke', phone: '08031234567' },
      giftNote: 'Happy birthday from Ada',
    },
    label: 'Gift order A',
  })
  if (!orderA) throw new Error('Could not create order A through /api/bachs/checkout.')

  let detail = await getOrderDetail(orderA.order._id)
  const oa = detail.order
  ok(
    'Gift order stored as pending payment + pending fulfilment',
    oa?.paymentStatus === 'pending' && oa?.status === 'pending',
    `${oa?.paymentStatus}/${oa?.status}`
  )
  ok(
    'Gift recipient name, phone and note stored',
    oa?.recipientName === 'Chidi Okeke' &&
      oa?.recipientPhone === '08031234567' &&
      oa?.giftNote === 'Happy birthday from Ada',
    `${oa?.recipientName} / ${oa?.recipientPhone}`
  )
  ok(
    'Zone, option, ETA and delivery fee snapshotted on the order',
    oa?.deliveryZoneId === primary.zone.id &&
      oa?.deliveryZoneName === primary.zone.name &&
      oa?.deliveryOption === orderA.option.code &&
      oa?.deliveryEtaMinDays === orderA.option.etaMinDays &&
      oa?.deliveryEtaMaxDays === orderA.option.etaMaxDays &&
      oa?.shippingCost === orderA.option.fee &&
      oa?.discountTotal === 0,
    `${oa?.deliveryZoneName} · ${oa?.deliveryOptionLabel} · fee ${formatNaira(oa?.shippingCost ?? 0)}`
  )
  ok(
    'Address area + landmark stored for fulfilment',
    oa?.shippingAddress?.area === 'Wuse II' &&
      oa?.shippingAddress?.landmark === 'Near Silverbird Cinema' &&
      oa?.deliveryArea === 'Wuse II' &&
      oa?.deliveryLandmark === 'Near Silverbird Cinema',
    `${oa?.deliveryArea} / ${oa?.deliveryLandmark}`
  )
  ok(
    'Totals snapshot matches server quote (subtotal, VAT, total)',
    oa?.subtotal === orderA.quote.pricing.subtotal &&
      oa?.tax === orderA.option.totals.tax &&
      oa?.total === orderA.option.totals.total,
    `items ${formatNaira(oa?.subtotal ?? 0)} + VAT ${formatNaira(oa?.tax ?? 0)} + delivery ${formatNaira(
      oa?.shippingCost ?? 0
    )} = ${formatNaira(oa?.total ?? 0)}`
  )
  ok(
    'Order timeline starts with pending',
    Array.isArray(oa?.timeline) && oa.timeline.some((entry) => entry.status === 'pending')
  )

  const failedEvent = buildWebhookEvent({
    type: 'collection.failed',
    eventId: `evt_qa_${RUN_TAG}_a_failed`,
    reference: orderA.reference,
    checkoutId: orderA.data.checkoutId,
    orderId: orderA.order._id,
    amount: oa.total,
    currency: 'NGN',
  })
  const failedRes = await sendWebhookEvent(failedEvent)
  ok(
    'Failed-payment webhook marks the order failed (outcome marked_failed)',
    failedRes.status === 200 && failedRes.json?.outcome === 'marked_failed',
    `HTTP ${failedRes.status} ${failedRes.text}`
  )
  detail = await getOrderDetail(orderA.order._id)
  ok(
    'Failed payment leaves the order unpaid (failed, pending)',
    detail.order?.paymentStatus === 'failed' && detail.order?.status === 'pending',
    `${detail.order?.paymentStatus}/${detail.order?.status}`
  )
  ok(
    'Payment event recorded with outcome + processed timestamp',
    detail.paymentEvents.some(
      (event) =>
        event.eventType === 'collection.failed' &&
        event.outcome === 'marked_failed' &&
        Boolean(event.processedAt)
    ),
    `${detail.paymentEvents.length} event(s)`
  )

  const duplicateFailed = await sendWebhookEvent(failedEvent)
  ok(
    'Duplicate delivery of the same event returns 200 { duplicate: true }',
    duplicateFailed.status === 200 && duplicateFailed.json?.duplicate === true,
    `HTTP ${duplicateFailed.status} ${duplicateFailed.text}`
  )

  // Raw-body hash fallback: no event id, same event body sent twice.
  const bodyHashEvent = buildWebhookEvent({
    type: 'checkout.expired',
    eventId: '',
    reference: orderA.reference,
    checkoutId: orderA.data.checkoutId,
    orderId: orderA.order._id,
    amount: oa.total,
    currency: 'NGN',
  })
  const bodyHashFirst = await sendWebhookEvent(bodyHashEvent)
  const bodyHashSecond = await sendWebhookEvent(bodyHashEvent)
  ok(
    'Event without an id is deduped by raw-body hash',
    bodyHashFirst.status === 200 &&
      bodyHashSecond.status === 200 &&
      bodyHashSecond.json?.duplicate === true &&
      !bodyHashFirst.json?.duplicate,
    `first=${bodyHashFirst.json?.outcome || bodyHashFirst.json?.duplicate}, second duplicate=${bodyHashSecond.json?.duplicate}`
  )

  const unpaidPack = await updateOrder(orderA.order._id, { status: 'packed' })
  ok(
    'Admin cannot mark an unpaid order packed (409 ORDER_NOT_PAID)',
    unpaidPack.status === 409 && unpaidPack.json?.code === 'ORDER_NOT_PAID',
    `HTTP ${unpaidPack.status} ${unpaidPack.json?.code || ''}`
  )
  const unpaidLegacy = await updateOrder(orderA.order._id, { status: 'processing' })
  ok(
    'Legacy "processing" behaves as packed and is blocked while unpaid (409 ORDER_NOT_PAID)',
    unpaidLegacy.status === 409 && unpaidLegacy.json?.code === 'ORDER_NOT_PAID',
    `HTTP ${unpaidLegacy.status}`
  )
  const setPaid = await updateOrder(orderA.order._id, { status: 'paid' })
  ok(
    'Admin cannot set payment status through the status field (400 INVALID_STATUS)',
    setPaid.status === 400 && setPaid.json?.code === 'INVALID_STATUS',
    `HTTP ${setPaid.status}`
  )
  const cancelA = await updateOrder(orderA.order._id, {
    status: 'cancelled',
    note: 'QA cancel before payment',
  })
  ok(
    'Admin can cancel an unpaid order',
    cancelA.status === 200 && cancelA.json?.order?.status === 'cancelled',
    `HTTP ${cancelA.status}`
  )
  const reopenA = await updateOrder(orderA.order._id, { status: 'pending' })
  ok(
    'Cancelled order is final (409 ORDER_FINAL)',
    reopenA.status === 409 && reopenA.json?.code === 'ORDER_FINAL',
    `HTTP ${reopenA.status}`
  )

  // ---- Scenario B: paid webhook, mismatch, duplicates, fulfilment --------
  info('\n-- Scenario B: paid webhook, mismatch/duplicates, admin fulfilment --')

  const secondary =
    zoneSummaries.find(
      (entry) =>
        entry.zone.id !== primary.zone.id &&
        Number(entry.zone.standardFee) !== Number(primary.zone.standardFee) &&
        entry.zone.expressEnabled
    ) ||
    zoneSummaries.find((entry) => entry.zone.id !== primary.zone.id) ||
    primary
  const optionCodeB = secondary.zone.expressEnabled ? 'express' : 'standard'
  // Build a quote-specific expected fee label in the failure message if needed.
  const orderB = await createPendingCheckout({
    state: secondary.state,
    optionCode: optionCodeB,
    token: `chk_qa_${RUN_TAG}_b`,
    label: 'Paid order B',
  })
  if (!orderB) throw new Error('Could not create order B through /api/bachs/checkout.')

  detail = await getOrderDetail(orderB.order._id)
  const ob0 = detail.order
  ok(
    'Second zone/option order stored with its own fee (different zone totals exercised)',
    ob0?.shippingCost === orderB.option.fee &&
      ob0?.total === orderB.option.totals.total &&
      ob0?.deliveryZoneName === secondary.zone.name &&
      ob0?.deliveryOption === orderB.option.code,
    `${ob0?.deliveryZoneName} · ${ob0?.deliveryOptionLabel} · fee ${formatNaira(ob0?.shippingCost ?? 0)} · total ${formatNaira(ob0?.total ?? 0)}`
  )
  ok(
    'Non-gift order stores no recipient/gift fields',
    ob0?.recipientName === null && ob0?.recipientPhone === null && ob0?.giftNote === null
  )

  const wrongAmount = buildWebhookEvent({
    type: 'checkout.completed',
    eventId: `evt_qa_${RUN_TAG}_b_underpaid`,
    reference: orderB.reference,
    checkoutId: orderB.data.checkoutId,
    orderId: orderB.order._id,
    amount: round2(ob0.total - 1),
    currency: 'NGN',
    paymentStatus: 'paid',
  })
  const wrongAmountRes = await sendWebhookEvent(wrongAmount)
  ok(
    'Underpaid webhook does not mark the order paid (outcome mismatch)',
    wrongAmountRes.status === 200 && wrongAmountRes.json?.outcome === 'mismatch',
    `HTTP ${wrongAmountRes.status} ${wrongAmountRes.text}`
  )
  const wrongCurrency = buildWebhookEvent({
    type: 'checkout.completed',
    eventId: `evt_qa_${RUN_TAG}_b_wrong_currency`,
    reference: orderB.reference,
    checkoutId: orderB.data.checkoutId,
    orderId: orderB.order._id,
    amount: ob0.total,
    currency: 'USD',
    paymentStatus: 'paid',
  })
  const wrongCurrencyRes = await sendWebhookEvent(wrongCurrency)
  ok(
    'Wrong-currency webhook does not mark the order paid (outcome mismatch)',
    wrongCurrencyRes.status === 200 && wrongCurrencyRes.json?.outcome === 'mismatch',
    `HTTP ${wrongCurrencyRes.status} ${wrongCurrencyRes.text}`
  )
  detail = await getOrderDetail(orderB.order._id)
  ok(
    'Mismatched payments leave the order pending (not paid)',
    detail.order?.paymentStatus === 'pending' && detail.order?.status === 'pending',
    `${detail.order?.paymentStatus}/${detail.order?.status}`
  )
  ok(
    'Mismatch events are audited with an error message',
    detail.paymentEvents.some(
      (event) => event.outcome === 'mismatch' && Boolean(event.lastError)
    ),
    `${detail.paymentEvents.filter((e) => e.outcome === 'mismatch').length} mismatch event(s)`
  )

  const paidEvent = buildWebhookEvent({
    type: 'checkout.completed',
    eventId: `evt_qa_${RUN_TAG}_b_paid`,
    reference: orderB.reference,
    checkoutId: orderB.data.checkoutId,
    orderId: orderB.order._id,
    amount: ob0.total,
    currency: 'NGN',
    paymentStatus: 'paid',
  })
  const paidRes = await sendWebhookEvent(paidEvent)
  ok(
    'Valid paid webhook fulfils the order (outcome paid)',
    paidRes.status === 200 && paidRes.json?.outcome === 'paid',
    `HTTP ${paidRes.status} ${paidRes.text}`
  )
  detail = await getOrderDetail(orderB.order._id)
  ok(
    'Order is now paid with fulfilment still pending',
    detail.order?.paymentStatus === 'paid' && detail.order?.status === 'pending',
    `${detail.order?.paymentStatus}/${detail.order?.status}`
  )

  const paidDuplicate = await sendWebhookEvent(paidEvent)
  ok(
    'Duplicate paid webhook returns 200 { duplicate: true }',
    paidDuplicate.status === 200 && paidDuplicate.json?.duplicate === true,
    `HTTP ${paidDuplicate.status} ${paidDuplicate.text}`
  )
  const paidAgain = buildWebhookEvent({
    type: 'checkout.completed',
    eventId: `evt_qa_${RUN_TAG}_b_paid_again`,
    reference: orderB.reference,
    checkoutId: orderB.data.checkoutId,
    orderId: orderB.order._id,
    amount: ob0.total,
    currency: 'NGN',
    paymentStatus: 'paid',
  })
  const paidAgainRes = await sendWebhookEvent(paidAgain)
  ok(
    'A new event for an already-paid order returns 200 already_paid',
    paidAgainRes.status === 200 && paidAgainRes.json?.outcome === 'already_paid',
    `HTTP ${paidAgainRes.status} ${paidAgainRes.text}`
  )
  const lateFailure = buildWebhookEvent({
    type: 'collection.failed',
    eventId: `evt_qa_${RUN_TAG}_b_late_failure`,
    reference: orderB.reference,
    checkoutId: orderB.data.checkoutId,
    orderId: orderB.order._id,
    amount: ob0.total,
    currency: 'NGN',
  })
  const lateFailureRes = await sendWebhookEvent(lateFailure)
  ok(
    'Late failure event never downgrades a paid order (outcome ignored_paid_order)',
    lateFailureRes.status === 200 && lateFailureRes.json?.outcome === 'ignored_paid_order',
    `HTTP ${lateFailureRes.status} ${lateFailureRes.text}`
  )
  detail = await getOrderDetail(orderB.order._id)
  ok(
    'Order remains paid after late failure',
    detail.order?.paymentStatus === 'paid' && detail.order?.status === 'pending'
  )

  const packedRes = await updateOrder(orderB.order._id, {
    status: 'packed',
    note: 'Packed by QA',
  })
  ok(
    'Admin marks paid order packed',
    packedRes.status === 200 && packedRes.json?.order?.status === 'packed',
    `HTTP ${packedRes.status}`
  )
  const trackingNumber = `TRK-QA-${RUN_TAG}`.toUpperCase()
  const shippedRes = await updateOrder(orderB.order._id, {
    status: 'shipped',
    trackingNumber,
    estimatedDelivery: '2–3 days',
    note: 'Handed to courier',
  })
  ok(
    'Admin marks packed order shipped with tracking + ETA',
    shippedRes.status === 200 &&
      shippedRes.json?.order?.status === 'shipped' &&
      shippedRes.json?.order?.trackingNumber === trackingNumber &&
      shippedRes.json?.order?.estimatedDelivery === '2–3 days',
    `HTTP ${shippedRes.status}`
  )
  const deliveredRes = await updateOrder(orderB.order._id, {
    status: 'delivered',
    note: 'Delivered to customer',
  })
  ok(
    'Admin marks shipped order delivered',
    deliveredRes.status === 200 && deliveredRes.json?.order?.status === 'delivered',
    `HTTP ${deliveredRes.status}`
  )
  const finalBack = await updateOrder(orderB.order._id, { status: 'packed' })
  ok(
    'Delivered order is final (409 ORDER_FINAL)',
    finalBack.status === 409 && finalBack.json?.code === 'ORDER_FINAL',
    `HTTP ${finalBack.status}`
  )
  const finalPending = await updateOrder(orderB.order._id, { status: 'pending' })
  ok(
    'Delivered order cannot return to pending (409 ORDER_FINAL)',
    finalPending.status === 409 && finalPending.json?.code === 'ORDER_FINAL',
    `HTTP ${finalPending.status}`
  )

  detail = await getOrderDetail(orderB.order._id)
  const timelineStatuses = (detail.order?.timeline || []).map((entry) => entry.status)
  ok(
    'Timeline records pending → packed → shipped → delivered',
    ['pending', 'packed', 'shipped', 'delivered'].every((status) =>
      timelineStatuses.includes(status)
    ),
    timelineStatuses.join(' → ')
  )
  ok(
    'Timeline notes stored',
    (detail.order?.timeline || []).some((entry) => entry.note === 'Handed to courier') &&
      (detail.order?.timeline || []).some((entry) => entry.note === 'Delivered to customer')
  )
  ok(
    'Tracking number + ETA persisted on the order',
    detail.order?.trackingNumber === trackingNumber && detail.order?.estimatedDelivery === '2–3 days',
    trackingNumber
  )

  const paidList = await api('GET', '/api/orders?paymentStatus=paid&limit=100', {
    headers: adminHeaders,
  })
  ok(
    'GET /api/orders?paymentStatus=paid includes the fulfilled order',
    paidList.ok &&
      Array.isArray(paidList.json?.orders) &&
      paidList.json.orders.some((order) => order.orderNumber === orderB.order.orderNumber)
  )
  const pendingList = await api('GET', '/api/orders?paymentStatus=pending&limit=100', {
    headers: adminHeaders,
  })
  ok(
    'Paid + failed orders are not listed under paymentStatus=pending',
    Array.isArray(pendingList.json?.orders) &&
      !pendingList.json.orders.some(
        (order) =>
          order.orderNumber === orderB.order.orderNumber || order.orderNumber === orderA.order.orderNumber
      )
  )

  const trackRes = await api('POST', '/api/orders/track', {
    body: { identifier: orderB.order.orderNumber, email: orderB.email },
  })
  ok(
    'Customer tracking endpoint returns the delivered order + tracking number',
    trackRes.status === 200 &&
      trackRes.json?.success === true &&
      trackRes.json?.data?.status === 'delivered' &&
      trackRes.json?.data?.trackingNumber === trackingNumber,
    `HTTP ${trackRes.status}`
  )

  // ---- Scenario C: checkout attempt isolation + late payment --------------
  info('\n-- Scenario C: checkout attempt isolation + late payment --')

  const sharedToken = `chk_qa_${RUN_TAG}_shared`
  const orderC1 = await createPendingCheckout({
    state: primary.state,
    optionCode: 'standard',
    token: sharedToken,
    label: 'Attempt C1 (token v1)',
  })
  const orderC2 = await createPendingCheckout({
    state: primary.state,
    optionCode: 'standard',
    token: sharedToken,
    label: 'Attempt C2 (token v2)',
  })
  if (orderC1 && orderC2) {
    const c1 = await getOrderDetail(orderC1.order._id)
    const c2 = await getOrderDetail(orderC2.order._id)
    ok(
      'New checkout attempt with the same token abandons the older pending order',
      c1.order?.paymentStatus === 'abandoned' && c2.order?.paymentStatus === 'pending',
      `C1=${c1.order?.paymentStatus}, C2=${c2.order?.paymentStatus}`
    )

    const latePaidC1 = buildWebhookEvent({
      type: 'checkout.completed',
      eventId: `evt_qa_${RUN_TAG}_c1_late_paid`,
      reference: orderC1.reference,
      checkoutId: orderC1.data.checkoutId,
      orderId: orderC1.order._id,
      amount: c1.order.total,
      currency: 'NGN',
      paymentStatus: 'paid',
    })
    const latePaidC1Res = await sendWebhookEvent(latePaidC1)
    const c1After = await getOrderDetail(orderC1.order._id)
    ok(
      'Late payment on an abandoned attempt still fulfils that order',
      latePaidC1Res.status === 200 &&
        latePaidC1Res.json?.outcome === 'paid' &&
        c1After.order?.paymentStatus === 'paid',
      `HTTP ${latePaidC1Res.status} ${latePaidC1Res.text}`
    )

    const cancelC2 = await updateOrder(orderC2.order._id, {
      status: 'cancelled',
      note: 'QA cleanup of superseded attempt',
    })
    ok(
      'Superseded pending attempt can be cancelled by admin',
      cancelC2.status === 200 && cancelC2.json?.order?.status === 'cancelled',
      `HTTP ${cancelC2.status}`
    )
  }

  // ---- Scenario D: cron sweep endpoint ------------------------------------
  info('\n-- Scenario D: sweep endpoint --')

  const sweepAnon = await api('POST', '/api/cron/sweep-orders', { body: {} })
  ok(
    'POST /api/cron/sweep-orders rejects anonymous callers (401)',
    sweepAnon.status === 401,
    `HTTP ${sweepAnon.status}`
  )
  const sweepAdmin = await api('POST', '/api/cron/sweep-orders', {
    headers: adminHeaders,
    body: {},
  })
  ok(
    'POST /api/cron/sweep-orders works for an admin',
    sweepAdmin.status === 200 &&
      sweepAdmin.json?.success === true &&
      typeof sweepAdmin.json?.swept === 'number',
    `HTTP ${sweepAdmin.status}, swept=${sweepAdmin.json?.swept}`
  )
  if (env.CRON_SECRET) {
    const sweepCron = await api('POST', '/api/cron/sweep-orders', {
      headers: { authorization: `Bearer ${env.CRON_SECRET}` },
      body: {},
    })
    ok(
      'POST /api/cron/sweep-orders accepts Authorization: Bearer $CRON_SECRET',
      sweepCron.status === 200 && sweepCron.json?.success === true,
      `HTTP ${sweepCron.status}`
    )
  } else {
    skip(
      'Cron Bearer auth for /api/cron/sweep-orders',
      'CRON_SECRET is not set in the local environment'
    )
  }
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

let fatalError = null
try {
  await main()
} catch (error) {
  fatalError = error
  console.error(`\nFATAL: ${error instanceof Error ? error.message : String(error)}`)
} finally {
  try {
    await restoreZoneIfNeeded()
  } catch (error) {
    console.error(
      `Could not restore delivery zone: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

console.log('\n== Summary ==')
console.log(`Passed: ${passed}  Failed: ${failed}  Skipped: ${skipped}`)
if (createdOrders.length > 0) {
  console.log('\nTest orders created (inspect/mark delivered in Admin → Orders):')
  for (const entry of createdOrders) {
    console.log(`  - ${entry.label}: #${entry.orderNumber}  ref=${entry.reference}  id=${entry.id}`)
  }
}
if (failures.length > 0) {
  console.log('\nFailures:')
  for (const failure of failures) {
    console.log(`  - ${failure.name}${failure.detail ? ` (${failure.detail})` : ''}`)
  }
}

// Use exitCode (not process.exit) so Node closes its HTTP sockets cleanly on
// Windows instead of tripping a libuv assertion during abrupt termination.
process.exitCode = fatalError || failed > 0 ? 1 : 0
