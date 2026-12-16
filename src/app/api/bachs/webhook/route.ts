import { NextRequest, NextResponse } from 'next/server'
import { verifyBachsWebhookSignature } from '@/lib/bachs'
import { markOrderPaymentFailed } from '@/lib/supabase'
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

/**
 * Confirm a paid checkout against our order.
 * Retries are harmless: fulfilment only happens on the transition to paid.
 */
async function handlePaid(event: BachsEvent) {
  const data = event.data || {}
  const checkoutId = typeof data.checkout_id === 'string' ? data.checkout_id : null

  const order = await findOrderForBachsPayment({
    orderId: typeof data.metadata?.order_id === 'string' ? data.metadata.order_id : null,
    checkoutId,
    reference: typeof data.reference === 'string' ? data.reference : null,
  })

  if (!order) {
    console.error('Bachs webhook has no matching order:', {
      eventId: event.id,
      type: event.type,
      checkoutId,
      reference: data.reference,
    })
    return
  }

  if (order.payment_status === 'paid') return

  try {
    assertPaymentMatchesOrder(order, {
      checkoutId: checkoutId || '',
      reference: data.reference || null,
      chargeId: data.charge?.payment_id || data.charge?.id || data.charge_id || null,
      amount: String(data.amount ?? ''),
      currency: String(data.currency ?? ''),
    })
  } catch (error) {
    if (error instanceof PaymentMismatchError) {
      // A retry cannot fix a mismatch; leave the order unpaid for manual review.
      console.error('Bachs webhook amount mismatch, order left unpaid:', {
        eventId: event.id,
        orderId: order.id,
        orderTotal: order.total,
        paidAmount: data.amount,
        currency: data.currency,
      })
      return
    }
    throw error
  }

  const { firstTime } = await fulfilOrder(order, {
    checkoutId: checkoutId || '',
    reference: data.reference || null,
    chargeId: data.charge?.payment_id || data.charge?.id || data.charge_id || null,
    amount: String(data.amount),
    currency: String(data.currency),
    eventId: event.id || null,
  })

  if (firstTime) {
    console.log(`Bachs payment fulfilled order ${order.order_number}`)
  }
}

async function handleUnpaid(event: BachsEvent) {
  const data = event.data || {}
  const order = await findOrderForBachsPayment({
    orderId: typeof data.metadata?.order_id === 'string' ? data.metadata.order_id : null,
    checkoutId: typeof data.checkout_id === 'string' ? data.checkout_id : null,
    reference: typeof data.reference === 'string' ? data.reference : null,
  })

  if (!order || order.payment_status === 'paid') return

  await markOrderPaymentFailed(order.id, {
    ...(order.metadata || {}),
    bachs_last_event: event.type || null,
    bachs_last_event_id: event.id || null,
    bachs_last_event_at: event.created_at || new Date().toISOString(),
  })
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

  try {
    switch (event.type) {
      case 'checkout.completed': {
        const paid =
          event.data?.payment_status === 'paid' ||
          event.data?.payment_status === 'succeeded'
        if (paid) {
          await handlePaid(event)
        }
        break
      }

      case 'collection.succeeded': {
        const status = String(event.data?.status || '').toUpperCase()
        if (status === 'SUCCEEDED' || status === 'OVERPAID') {
          await handlePaid(event)
        } else {
          // ACCEPTED (e.g. underpaid) needs a human; do not fulfil automatically.
          console.warn('Bachs collection succeeded with status that needs review:', {
            eventId: event.id,
            status,
            checkoutId: event.data?.checkout_id,
          })
        }
        break
      }

      case 'collection.failed':
      case 'collection.underpaid':
      case 'checkout.expired':
        await handleUnpaid(event)
        break

      default:
        // Ignore event types this endpoint does not subscribe to.
        break
    }
  } catch (error) {
    console.error('Bachs webhook handling failed:', error)
    // Non-2xx makes Bachs retry the delivery.
    return NextResponse.json({ error: 'Webhook handling failed' }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}
