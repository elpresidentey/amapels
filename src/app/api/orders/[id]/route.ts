import { NextRequest, NextResponse } from 'next/server'
import { getOrder, getPaymentEventsForOrder, updateOrderStatus } from '@/lib/supabase'
import { requireAdmin } from '@/lib/admin-guard'
import {
  FULFILMENT_STATUSES,
  FULFILMENT_STATUS_LABELS,
  normalizeFulfilmentStatus,
  serializeAdminOrder,
  type FulfilmentStatus,
} from '@/lib/orderPayments'
import { sendOrderStatusUpdate } from '@/lib/email'
import { orderEtaLabel } from '@/lib/delivery'

interface OrderBody {
  status?: unknown
  trackingNumber?: unknown
  estimatedDelivery?: unknown
  note?: unknown
}

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authError = requireAdmin(request)
  if (authError) return authError

  try {
    const order = await getOrder(params.id)

    let paymentEvents: Array<Record<string, unknown>> = []
    try {
      const events = await getPaymentEventsForOrder(order.id)
      paymentEvents = events.map((event) => ({
        id: event.id,
        eventId: event.event_id,
        eventType: event.event_type,
        outcome: event.outcome,
        amount: event.amount,
        currency: event.currency,
        lastError: event.last_error,
        receivedAt: event.received_at,
        processedAt: event.processed_at,
      }))
    } catch (eventError) {
      // Audit table may not exist until the delivery migration is applied.
      console.error('Could not load payment events for order:', eventError)
    }

    return NextResponse.json({ order: serializeAdminOrder(order), paymentEvents })
  } catch (error) {
    console.error('Order fetch error:', error)
    return NextResponse.json({ error: 'Order not found' }, { status: 404 })
  }
}

/**
 * Admin fulfilment update: pending -> packed -> shipped -> delivered, or cancel.
 * Payment status is never editable here (only Bachs verification/webhooks mark
 * an order paid), and fulfilment beyond pending requires payment_status=paid.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authError = requireAdmin(request)
  if (authError) return authError

  let body: OrderBody
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 })
  }

  const rawStatus = typeof body.status === 'string' ? body.status.trim() : ''
  if (!rawStatus) {
    return NextResponse.json({ error: 'Status is required' }, { status: 400 })
  }

  const nextStatus = normalizeFulfilmentStatus(rawStatus)
  if (!nextStatus) {
    return NextResponse.json(
      {
        error: `Status must be one of: ${FULFILMENT_STATUSES.join(', ')}. Payment status is set by the payment provider only.`,
        code: 'INVALID_STATUS',
      },
      { status: 400 }
    )
  }

  // Optional fields: validate before touching the DB.
  let trackingNumber: string | null | undefined
  if (Object.prototype.hasOwnProperty.call(body, 'trackingNumber')) {
    if (body.trackingNumber === null || body.trackingNumber === '') {
      trackingNumber = null
    } else if (typeof body.trackingNumber === 'string') {
      const value = body.trackingNumber.trim()
      if (value.length > 120) {
        return NextResponse.json(
          { error: 'Tracking number must be 120 characters or fewer' },
          { status: 400 }
        )
      }
      trackingNumber = value || null
    } else {
      return NextResponse.json({ error: 'Tracking number must be text or null' }, { status: 400 })
    }
  }

  let estimatedDelivery: string | null | undefined
  if (Object.prototype.hasOwnProperty.call(body, 'estimatedDelivery')) {
    if (body.estimatedDelivery === null || body.estimatedDelivery === '') {
      estimatedDelivery = null
    } else if (typeof body.estimatedDelivery === 'string') {
      const value = body.estimatedDelivery.trim()
      if (value.length > 120) {
        return NextResponse.json(
          { error: 'Estimated delivery must be 120 characters or fewer' },
          { status: 400 }
        )
      }
      estimatedDelivery = value || null
    } else {
      return NextResponse.json(
        { error: 'Estimated delivery must be text or null' },
        { status: 400 }
      )
    }
  }

  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 240) : ''

  let order
  try {
    order = await getOrder(params.id)
  } catch {
    return NextResponse.json({ error: 'Order not found' }, { status: 404 })
  }

  const currentStatus = normalizeFulfilmentStatus(order.status) || 'pending'

  // Never allow unfulfilled/unpaid orders to jump ahead of payment.
  if (
    (nextStatus === 'packed' || nextStatus === 'shipped' || nextStatus === 'delivered') &&
    order.payment_status !== 'paid'
  ) {
    return NextResponse.json(
      {
        error: 'Only paid orders can be marked packed, shipped or delivered.',
        code: 'ORDER_NOT_PAID',
        paymentStatus: order.payment_status,
      },
      { status: 409 }
    )
  }

  // Delivered and cancelled are final states.
  if (
    (currentStatus === 'delivered' || currentStatus === 'cancelled') &&
    nextStatus !== currentStatus
  ) {
    return NextResponse.json(
      {
        error: `This order is already ${currentStatus} and can no longer be changed.`,
        code: 'ORDER_FINAL',
      },
      { status: 409 }
    )
  }

  const nowIso = new Date().toISOString()
  const metadata = {
    ...(order.metadata && typeof order.metadata === 'object' ? order.metadata : {}),
  } as Record<string, any>
  const timeline = Array.isArray(metadata.timeline)
    ? metadata.timeline.filter((entry: any) => entry && typeof entry === 'object')
    : []
  const statusChanged = nextStatus !== currentStatus
  if (statusChanged || note) {
    timeline.push({
      status: nextStatus,
      at: nowIso,
      ...(note ? { note } : {}),
    })
  }
  metadata.timeline = timeline.slice(-50)

  try {
    const updated = await updateOrderStatus(params.id, nextStatus, {
      ...(trackingNumber !== undefined ? { trackingNumber } : {}),
      ...(estimatedDelivery !== undefined ? { estimatedDelivery } : {}),
      metadata,
    })

    // Notify the customer when a paid order changes to a customer-facing stage,
    // or when tracking details are added while the order is packed/shipped.
    const previousTracking = (order.tracking_number || '').trim()
    const currentTracking = (updated.tracking_number || '').trim()
    const trackingChanged = trackingNumber !== undefined && currentTracking !== previousTracking
    const notifiableStatuses = new Set<FulfilmentStatus>(['packed', 'shipped', 'delivered', 'cancelled'])
    const shouldEmailCustomer =
      updated.payment_status === 'paid' &&
      ((statusChanged && notifiableStatuses.has(nextStatus)) ||
        (trackingChanged &&
          !statusChanged &&
          (nextStatus === 'packed' || nextStatus === 'shipped')))

    let statusEmailSent = false
    if (shouldEmailCustomer) {
      try {
        const result = await sendOrderStatusUpdate({
          customerName: updated.customer_name,
          customerEmail: updated.customer_email,
          orderNumber: updated.order_number,
          status: nextStatus,
          statusLabel: FULFILMENT_STATUS_LABELS[nextStatus],
          trackingNumber: updated.tracking_number || null,
          estimatedDelivery:
            updated.estimated_delivery ||
            orderEtaLabel(updated.delivery_eta_min_days, updated.delivery_eta_max_days) ||
            null,
          note: note || null,
        })
        statusEmailSent = result.sent
      } catch (emailError) {
        // A mail outage must never fail the admin fulfilment update.
        console.error('Order status email failed:', emailError)
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Order status updated successfully',
      order: serializeAdminOrder(updated),
      statusEmailSent,
    })
  } catch (error) {
    console.error('Order update error:', error)
    return NextResponse.json({ error: 'Failed to update order' }, { status: 500 })
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  return PUT(request, { params })
}

export const dynamic = 'force-dynamic'
