import { NextRequest, NextResponse } from 'next/server'
import { checkoutSessionIsPaid, retrieveBachsCheckoutSession } from '@/lib/bachs'
import {
  assertPaymentMatchesOrder,
  findOrderForBachsPayment,
  PaymentMismatchError,
  fulfilOrder,
  serializeOrder,
} from '@/lib/orderPayments'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/bachs/verify
 *
 * Body: { checkoutId } or { reference } (the AMP-... reference we generated).
 *
 * The server asks Bachs for the session, checks it is paid in full and that
 * amount, currency and reference all match the stored order before marking it
 * paid. Called by the checkout complete page (and safe to retry).
 */
export async function POST(request: NextRequest) {
  let body: { checkoutId?: unknown; reference?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 })
  }

  let checkoutId = typeof body.checkoutId === 'string' ? body.checkoutId.trim() : ''
  const reference = typeof body.reference === 'string' ? body.reference.trim() : ''

  if (!checkoutId && !reference) {
    return NextResponse.json(
      { error: 'checkoutId or reference is required' },
      { status: 400 }
    )
  }

  // When the page only has our reference, resolve the Bachs checkout id from
  // the stored order metadata.
  if (!checkoutId && reference) {
    let storedOrder = null
    try {
      storedOrder = await findOrderForBachsPayment({ reference })
    } catch (error) {
      console.error('Could not look up order by reference:', error)
    }
    if (!storedOrder) {
      return NextResponse.json(
        { error: 'We could not find an order for that payment reference.' },
        { status: 404 }
      )
    }
    const storedCheckoutId =
      typeof storedOrder.metadata?.bachs_checkout_id === 'string'
        ? storedOrder.metadata.bachs_checkout_id.trim()
        : ''
    if (!storedCheckoutId) {
      return NextResponse.json(
        {
          success: false,
          pending: true,
          code: 'CHECKOUT_NOT_READY',
          message: 'Payment is still being confirmed',
        },
        { status: 409 }
      )
    }
    checkoutId = storedCheckoutId
  }

  let session
  try {
    session = await retrieveBachsCheckoutSession(checkoutId)
  } catch (error) {
    console.error('Could not retrieve Bachs checkout session:', error)
    return NextResponse.json(
      { error: 'Could not check the payment with Bachs. Please try again.' },
      { status: 502 }
    )
  }

  if (!checkoutSessionIsPaid(session)) {
    return NextResponse.json(
      {
        success: false,
        pending: session.status === 'open',
        status: session.status,
        paymentStatus: session.payment_status || null,
        message:
          session.status === 'open'
            ? 'Payment is still being confirmed'
            : `Checkout is ${session.status}`,
      },
      { status: 409 }
    )
  }

  const order = await findOrderForBachsPayment({
    orderId: session.metadata?.order_id,
    checkoutId,
    reference: session.reference,
  })

  if (!order) {
    console.error('Paid Bachs checkout has no matching order:', {
      checkoutId,
      reference: session.reference,
      metadata: session.metadata,
    })
    return NextResponse.json(
      { error: 'We could not match this payment to an order. Please contact support.' },
      { status: 404 }
    )
  }

  const amount = session.amount || session.charge?.amount || ''
  const currency = session.currency || session.charge?.currency || ''
  const chargeId = session.charge?.payment_id || session.charge?.id || null

  try {
    assertPaymentMatchesOrder(order, {
      checkoutId,
      reference: session.reference,
      chargeId,
      amount,
      currency,
    })
  } catch (error) {
    if (error instanceof PaymentMismatchError) {
      console.error('Bachs payment does not match order:', {
        orderId: order.id,
        orderTotal: order.total,
        paidAmount: amount,
        currency,
        reference: session.reference,
      })
      return NextResponse.json(
        { error: 'The payment amount does not match this order. Please contact support.' },
        { status: 422 }
      )
    }
    throw error
  }

  try {
    const { order: paidOrder } = await fulfilOrder(order, {
      checkoutId,
      reference: session.reference,
      chargeId,
      amount,
      currency,
    })

    return NextResponse.json({
      success: true,
      order: serializeOrder(paidOrder),
    })
  } catch (error) {
    console.error('Could not fulfil verified order:', error)
    return NextResponse.json(
      { error: 'Payment confirmed but we could not finish your order. Please contact support.' },
      { status: 500 }
    )
  }
}
