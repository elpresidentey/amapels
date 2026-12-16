// Fulfilment shared by the browser verification route and the webhook.
// Both can race for the same payment; only the request that flips the order to
// paid sends the confirmation email, thanks to markOrderPaid's conditional update.

import { getOrder, getOrderByCheckoutId, getOrderByReference, markOrderPaid, Order } from './supabase'
import { sendOrderConfirmation } from './email'
import { subscribeToNewsletter } from './newsletter'
import { amountsMatch, CURRENCY } from './pricing'

export class PaymentMismatchError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PaymentMismatchError'
  }
}

export interface BachsPayment {
  checkoutId: string
  reference?: string | null
  chargeId?: string | null
  amount: string
  currency: string
  eventId?: string | null
}

export async function findOrderForBachsPayment(input: {
  orderId?: string | null
  checkoutId?: string | null
  reference?: string | null
}): Promise<Order | null> {
  if (input.orderId) {
    try {
      return await getOrder(input.orderId)
    } catch {
      // Fall through to the other lookups.
    }
  }

  if (input.checkoutId) {
    try {
      const byCheckout = await getOrderByCheckoutId(input.checkoutId)
      if (byCheckout) return byCheckout
    } catch {
      // Fall through.
    }
  }

  if (input.reference) {
    try {
      return await getOrderByReference(input.reference)
    } catch {
      // Not found.
    }
  }

  return null
}

export function assertPaymentMatchesOrder(order: Order, payment: BachsPayment) {
  const currency = (payment.currency || '').toUpperCase()
  if (currency !== CURRENCY) {
    throw new PaymentMismatchError(
      `Payment currency ${currency || '(none)'} does not match order currency ${CURRENCY}`
    )
  }
  if (!amountsMatch(payment.amount, order.total)) {
    throw new PaymentMismatchError(
      `Paid amount ${payment.amount} does not match order total ${order.total}`
    )
  }
}

/**
 * Mark an order paid and send the customer their confirmation.
 * Safe to call repeatedly; returns firstTime=false when it was already paid.
 */
export async function fulfilOrder(order: Order, payment: BachsPayment) {
  if (order.payment_status === 'paid') {
    return { order, firstTime: false }
  }

  const metadata = {
    ...(order.metadata || {}),
    payment_provider: 'bachs',
    bachs_checkout_id: payment.checkoutId,
    bachs_reference: payment.reference || null,
    bachs_charge_id: payment.chargeId || null,
    bachs_amount: payment.amount,
    bachs_currency: payment.currency,
    bachs_paid_at: new Date().toISOString(),
    ...(payment.eventId ? { bachs_event_id: payment.eventId } : {}),
  }

  const updated = await markOrderPaid(order.id, {
    payment_reference: order.payment_reference || payment.reference || null,
    metadata,
  })

  if (!updated) {
    // Another delivery/verification won the race.
    const latest = await getOrder(order.id).catch(() => order)
    return { order: latest, firstTime: false }
  }

  try {
    await sendOrderConfirmation({
      customerName: updated.customer_name,
      customerEmail: updated.customer_email,
      orderNumber: updated.order_number,
      items: (updated.items || []).map((item) => ({
        name: item.name,
        quantity: item.quantity,
        price: item.price,
      })),
      subtotal: updated.subtotal,
      shippingCost: updated.shipping_cost,
      tax: updated.tax,
      total: updated.total,
      paymentReference: updated.payment_reference,
      estimatedDelivery: updated.estimated_delivery,
      shippingAddress: {
        street: updated.shipping_address?.street || '',
        city: updated.shipping_address?.city || '',
        state: updated.shipping_address?.state || '',
        country: updated.shipping_address?.country || '',
        postalCode: updated.shipping_address?.postalCode || '',
      },
    })
  } catch (error) {
    // sendOrderConfirmation already swallows its own failures; this is defensive.
    console.error('Order confirmation email failed:', error)
  }

  if ((updated.metadata as any)?.marketingOptIn === true) {
    try {
      await subscribeToNewsletter({
        email: updated.customer_email,
        name: updated.customer_name,
        source: 'checkout',
        orderReference: updated.order_number,
        metadata: { orderId: updated.id },
      })
    } catch (error) {
      console.error('Newsletter opt-in failed for order', updated.order_number, error)
    }
  }

  return { order: updated, firstTime: true }
}

export function serializeOrder(order: Order) {
  return {
    id: order.id,
    orderNumber: order.order_number,
    trackingNumber: order.tracking_number,
    paymentReference: order.payment_reference,
    paymentStatus: order.payment_status,
    status: order.status,
    customerName: order.customer_name,
    customerEmail: order.customer_email,
    customerPhone: order.customer_phone,
    items: order.items,
    shippingAddress: order.shipping_address,
    subtotal: order.subtotal,
    shippingCost: order.shipping_cost,
    tax: order.tax,
    total: order.total,
    createdAt: order.created_at,
  }
}
