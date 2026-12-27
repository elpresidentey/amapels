// Fulfilment shared by the browser verification route and the webhook.
// Both can race for the same payment; only the request that flips the order to
// paid sends the confirmation email, thanks to markOrderPaid's conditional update.

import { getOrder, getOrderByCheckoutId, getOrderByReference, markOrderPaid, Order } from './supabase'
import {
  sendOrderConfirmation,
  sendOwnerOrderAlert,
  type OrderConfirmationData,
} from './email'
import { subscribeToNewsletter } from './newsletter'
import { amountsMatch, CURRENCY } from './pricing'
import { deliveryOptionLabel, orderEtaLabel } from './delivery'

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
  const orderReference = (order.payment_reference || '').trim()
  const paymentReference = (payment.reference || '').trim()
  if (orderReference && paymentReference && orderReference !== paymentReference) {
    throw new PaymentMismatchError(
      `Payment reference ${paymentReference} does not match order reference ${orderReference}`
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

  const emailData: OrderConfirmationData = {
    customerName: updated.customer_name,
    customerEmail: updated.customer_email,
    customerPhone: updated.customer_phone,
    orderNumber: updated.order_number,
    items: (updated.items || []).map((item) => ({
      name: item.name,
      quantity: item.quantity,
      price: item.price,
    })),
    subtotal: updated.subtotal,
    shippingCost: updated.shipping_cost,
    discount: Number(updated.discount_total) || 0,
    tax: updated.tax,
    total: updated.total,
    paymentReference: updated.payment_reference,
    estimatedDelivery: updated.estimated_delivery,
    deliveryOptionLabel: deliveryOptionLabel(updated.delivery_option),
    deliveryZoneName: updated.delivery_zone_name || null,
    deliveryEtaLabel: orderEtaLabel(updated.delivery_eta_min_days, updated.delivery_eta_max_days),
    recipientName: updated.recipient_name || null,
    recipientPhone: updated.recipient_phone || null,
    giftNote: updated.gift_note || null,
    shippingAddress: {
      street: updated.shipping_address?.street || '',
      city: updated.shipping_address?.city || '',
      state: updated.shipping_address?.state || '',
      country: updated.shipping_address?.country || '',
      postalCode: updated.shipping_address?.postalCode || '',
      area: updated.shipping_address?.area || updated.delivery_area || '',
      landmark: updated.shipping_address?.landmark || updated.delivery_landmark || '',
    },
  }

  try {
    // Send the customer confirmation and owner alert together so a slow mail
    // provider cannot double the checkout verification wait.
    await Promise.all([
      sendOrderConfirmation(emailData),
      sendOwnerOrderAlert(emailData),
    ])
  } catch (error) {
    // Both senders swallow their own failures; this is defensive.
    console.error('Order confirmation or owner alert failed:', error)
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

/** Fulfilment statuses shown to customers and admins (legacy processing -> packed). */
export const FULFILMENT_STATUSES = ['pending', 'packed', 'shipped', 'delivered', 'cancelled'] as const
export type FulfilmentStatus = (typeof FULFILMENT_STATUSES)[number]

export const FULFILMENT_STATUS_LABELS: Record<FulfilmentStatus, string> = {
  pending: 'Pending',
  packed: 'Packed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
}

export function normalizeFulfilmentStatus(status: unknown): FulfilmentStatus | null {
  const value = typeof status === 'string' ? status.trim().toLowerCase() : ''
  if (value === 'processing') return 'packed'
  return (FULFILMENT_STATUSES as readonly string[]).includes(value)
    ? (value as FulfilmentStatus)
    : null
}

export function serializeOrder(order: Order) {
  return {
    id: order.id,
    orderNumber: order.order_number,
    trackingNumber: order.tracking_number,
    estimatedDelivery: order.estimated_delivery,
    paymentReference: order.payment_reference,
    paymentStatus: order.payment_status,
    status: normalizeFulfilmentStatus(order.status) || order.status,
    customerName: order.customer_name,
    customerEmail: order.customer_email,
    customerPhone: order.customer_phone,
    items: order.items,
    shippingAddress: order.shipping_address,
    recipientName: order.recipient_name || null,
    recipientPhone: order.recipient_phone || null,
    giftNote: order.gift_note || null,
    deliveryZoneId: order.delivery_zone_id || null,
    deliveryZoneName: order.delivery_zone_name || null,
    deliveryOption: order.delivery_option || null,
    deliveryOptionLabel: deliveryOptionLabel(order.delivery_option),
    deliveryEtaMinDays: order.delivery_eta_min_days ?? null,
    deliveryEtaMaxDays: order.delivery_eta_max_days ?? null,
    deliveryEtaLabel: orderEtaLabel(order.delivery_eta_min_days, order.delivery_eta_max_days),
    deliveryArea: order.delivery_area || order.shipping_address?.area || null,
    deliveryLandmark: order.delivery_landmark || order.shipping_address?.landmark || null,
    subtotal: order.subtotal,
    shippingCost: order.shipping_cost,
    discountTotal: Number(order.discount_total) || 0,
    tax: order.tax,
    total: order.total,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
  }
}

export interface OrderTimelineEntry {
  status: string
  at: string
  note?: string | null
}

/** Admin order shape: serialized order + `_id` + fulfilment timeline. */
export function serializeAdminOrder(order: Order) {
  const metadata = (
    order.metadata && typeof order.metadata === 'object' ? order.metadata : {}
  ) as Record<string, any>
  const timeline: OrderTimelineEntry[] = Array.isArray(metadata.timeline)
    ? metadata.timeline.filter((entry: any) => entry && typeof entry === 'object')
    : []

  return {
    ...serializeOrder(order),
    _id: order.id,
    timeline,
  }
}
