import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'crypto'
import { verifyBachsWebhookSignature } from '@/lib/bachs'
import {
  claimPaymentEvent,
  finishPaymentEvent,
  markOrderPaymentFailed,
} from '@/lib/supabase'
import {
  assertPaymentMatchesOrder,
  findOrderForBachsPayment,
  fulfilOrder,
  PaymentMismatchError,
} from '@/lib/orderPayments'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface BachsEvent {
  id?: string
  type?: string
  created_at?: string
  data?: Record<string, any>
}

type EventKind = 'paid' | 'unpaid' | 'ignored' | 'unknown'

/** Decide what a verified Bachs event means for our orders. */
function classifyEvent(event: BachsEvent): EventKind {
  switch (event.type) {
    case 'checkout.completed': {
      const paymentStatus = event.data?.payment_status
      return paymentStatus === 'paid' || paymentStatus === 'succeeded' ? 'paid' : 'ignored'
    }

    case 'collection.succeeded': {
      const status = String(event.data?.status || '').toUpperCase()
      // ACCEPTED (e.g. underpaid) needs a human; never fulfil automatically.
      return status === 'SUCCEEDED' || status === 'OVERPAID' ? 'paid' : 'ignored'
    }

    case 'collection.failed':
    case 'collection.underpaid':
    case 'checkout.expired':
      return 'unpaid'

    default:
      return 'unknown'
  }
}

interface HandlerResult {
  outcome: string
  orderId?: string | null
  error?: string | null
}

/**
 * Confirm a paid checkout against our order.
 * Retries are harmless: fulfilment only happens on the transition to paid.
 */
async function handlePaid(event: BachsEvent): Promise<HandlerResult> {
  const data = event.data || {}
  const checkoutId = typeof data.checkout_id === 'string' ? data.checkout_id : null
  const reference = typeof data.reference === 'string' ? data.reference : null

  const order = await findOrderForBachsPayment({
    orderId: typeof data.metadata?.order_id === 'string' ? data.metadata.order_id : null,
    checkoutId,
    reference,
  })

  if (!order) {
    console.error('Bachs webhook has no matching order:', {
      eventId: event.id,
      type: event.type,
      checkoutId,
      reference,
    })
    return { outcome: 'order_not_found' }
  }

  if (order.payment_status === 'paid') {
    return { outcome: 'already_paid', orderId: order.id }
  }

  const payment = {
    checkoutId: checkoutId || '',
    reference,
    chargeId: data.charge?.payment_id || data.charge?.id || data.charge_id || null,
    amount: String(data.amount ?? ''),
    currency: String(data.currency ?? ''),
    eventId: event.id || null,
  }

  try {
    assertPaymentMatchesOrder(order, payment)
  } catch (error) {
    if (error instanceof PaymentMismatchError) {
      // A retry cannot fix a mismatch; leave the order unpaid for manual review.
      console.error('Bachs webhook payment mismatch, order left unpaid:', {
        eventId: event.id,
        orderId: order.id,
        orderTotal: order.total,
        orderReference: order.payment_reference,
        paidAmount: data.amount,
        currency: data.currency,
        reference,
        reason: error.message,
      })
      return { outcome: 'mismatch', orderId: order.id, error: error.message }
    }
    throw error
  }

  const { firstTime } = await fulfilOrder(order, payment)

  if (firstTime) {
    console.log(`Bachs payment fulfilled order ${order.order_number}`)
  }

  return { outcome: firstTime ? 'paid' : 'already_paid', orderId: order.id }
}

async function handleUnpaid(event: BachsEvent): Promise<HandlerResult> {
  const data = event.data || {}
  const order = await findOrderForBachsPayment({
    orderId: typeof data.metadata?.order_id === 'string' ? data.metadata.order_id : null,
    checkoutId: typeof data.checkout_id === 'string' ? data.checkout_id : null,
    reference: typeof data.reference === 'string' ? data.reference : null,
  })

  if (!order) {
    return { outcome: 'order_not_found' }
  }

  if (order.payment_status === 'paid') {
    // A late failure/expiry event must never downgrade a paid order.
    return { outcome: 'ignored_paid_order', orderId: order.id }
  }

  const updated = await markOrderPaymentFailed(order.id, {
    ...(order.metadata || {}),
    bachs_last_event: event.type || null,
    bachs_last_event_id: event.id || null,
    bachs_last_event_at: event.created_at || new Date().toISOString(),
  })

  return {
    outcome: updated ? 'marked_failed' : `ignored_${order.payment_status}`,
    orderId: order.id,
  }
}

/** Stable dedupe key: Bachs' event id, or a hash of the raw body for retries. */
function eventKeyFor(event: BachsEvent, rawBody: string): string {
  const id = typeof event.id === 'string' ? event.id.trim() : ''
  if (id) return `bachs:evt:${id}`
  const hash = createHash('sha256').update(rawBody, 'utf8').digest('hex').slice(0, 32)
  return `bachs:body:${hash}`
}

export async function POST(request: NextRequest) {
  const secret = process.env.BACHS_WEBHOOK_SECRET?.trim()
  if (!secret) {
    console.error('BACHS_WEBHOOK_SECRET is not configured')
    return NextResponse.json({ error: 'Webhook is not configured' }, { status: 500 })
  }

  // Signature is computed over the raw body, so read it before parsing.
  const rawBody = await request.text()

  if (!verifyBachsWebhookSignature(rawBody, request.headers, secret)) {
    console.warn('Rejected Bachs webhook with an invalid signature')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }

  let event: BachsEvent
  try {
    event = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  if (!event?.type) {
    return NextResponse.json({ error: 'Missing event type' }, { status: 400 })
  }

  const eventType = String(event.type)
  const kind = classifyEvent(event)

  // Ignore event types this endpoint does not subscribe to.
  if (kind === 'unknown') {
    return NextResponse.json({ received: true, ignored: true })
  }

  const data = event.data || {}
  const eventKey = eventKeyFor(event, rawBody)
  const eventId = typeof event.id === 'string' && event.id.trim() ? event.id.trim() : null
  const rawAmount = data.amount === undefined || data.amount === null ? NaN : Number(data.amount)

  // Record the event first; a duplicate delivery of an already-processed
  // event is acknowledged with 200 and changes nothing.
  let claim
  try {
    claim = await claimPaymentEvent({
      id: eventKey,
      provider: 'bachs',
      eventId,
      eventType,
      amount: Number.isFinite(rawAmount) ? rawAmount : null,
      currency: typeof data.currency === 'string' ? data.currency : null,
      payload: event as Record<string, any>,
    })
  } catch (error) {
    console.error('Could not record Bachs webhook event:', error)
    // Non-2xx makes Bachs retry the delivery.
    return NextResponse.json({ error: 'Webhook handling failed' }, { status: 500 })
  }

  if (claim.alreadyProcessed) {
    return NextResponse.json({ received: true, duplicate: true })
  }

  try {
    let result: HandlerResult
    if (kind === 'paid') {
      result = await handlePaid(event)
    } else if (kind === 'unpaid') {
      result = await handleUnpaid(event)
    } else {
      console.warn('Bachs webhook event needs manual review:', {
        eventId: event.id,
        type: eventType,
        status: data.status,
        paymentStatus: data.payment_status,
      })
      result = { outcome: 'ignored_needs_review', orderId: null }
    }

    await finishPaymentEvent(eventKey, {
      outcome: result.outcome,
      orderId: result.orderId ?? null,
      processed: true,
      lastError: result.error ?? null,
    })

    return NextResponse.json({ received: true, outcome: result.outcome })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.error('Bachs webhook handling failed:', error)
    try {
      await finishPaymentEvent(eventKey, {
        outcome: 'error',
        processed: false,
        lastError: message,
      })
    } catch (finishError) {
      console.error('Could not record Bachs webhook failure:', finishError)
    }
    // Non-2xx makes Bachs retry the delivery.
    return NextResponse.json({ error: 'Webhook handling failed' }, { status: 500 })
  }
}
