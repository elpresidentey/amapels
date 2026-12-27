import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { checkApiRateLimit } from '@/lib/apiRateLimit'
import { orderEtaLabel } from '@/lib/delivery'
import { normalizeFulfilmentStatus } from '@/lib/orderPayments'

export const dynamic = 'force-dynamic'

const STATUS_LABELS: Record<string, string> = {
  pending: 'Order placed',
  packed: 'Packed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
}

const STATUS_LOCATIONS: Record<string, string> = {
  pending: 'Order received',
  packed: 'Packed at the AMAPELS studio',
  shipped: 'On its way to you',
  delivered: 'Delivered',
  cancelled: 'Order cancelled',
}

export async function POST(request: NextRequest) {
  try {
    const rate = await checkApiRateLimit(request, 'order-tracking', 20, 10 * 60 * 1000)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Too many tracking attempts. Please try again shortly.' }, {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      })
    }

    const body = await request.json().catch(() => null)
    const identifier = typeof body?.identifier === 'string' ? body.identifier.trim().slice(0, 100) : ''
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : ''
    if (!identifier || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Enter your order number and the email used at checkout.' }, { status: 400 })
    }
    if (!supabase) return NextResponse.json({ error: 'Order tracking is temporarily unavailable.' }, { status: 503 })

    const column = identifier.toUpperCase().startsWith('TRK') ? 'tracking_number' : 'order_number'
    const { data: order, error } = await supabase
      .from('orders')
      .select(
        'order_number,status,estimated_delivery,tracking_number,created_at,metadata,delivery_option,delivery_eta_min_days,delivery_eta_max_days,delivery_zone_name'
      )
      .eq(column, identifier)
      .eq('customer_email', email)
      .maybeSingle()
    if (error) throw error
    if (!order) return NextResponse.json({ error: 'Order not found. Check your details and try again.' }, { status: 404 })

    const status = normalizeFulfilmentStatus(order.status) || 'pending'
    const rawTimeline = Array.isArray(order.metadata?.timeline) ? order.metadata.timeline : []

    const timeline = rawTimeline
      .filter((entry: any) => entry && typeof entry === 'object')
      .slice(0, 20)
      .map((entry: any) => {
        // Current entries: { status: machineStatus, at: ISO, note? }
        if (typeof entry.at === 'string' || typeof entry.status === 'string') {
          const machine = normalizeFulfilmentStatus(entry.status)
          if (!machine) {
            // Legacy custom entries from older admin tooling
            return {
              date: typeof entry.date === 'string' ? entry.date.slice(0, 40) : '',
              time: typeof entry.time === 'string' ? entry.time.slice(0, 30) : '',
              status: typeof entry.status === 'string' ? entry.status.slice(0, 120) : '',
              location: typeof entry.location === 'string' ? entry.location.slice(0, 120) : '',
              completed: entry.completed === true,
              statusCode: null as string | null,
            }
          }
          const when = typeof entry.at === 'string' ? new Date(entry.at) : null
          const validDate = when !== null && !Number.isNaN(when.getTime())
          return {
            date: validDate ? when.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }) : '',
            time: validDate ? when.toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' }) : '',
            status: STATUS_LABELS[machine] || machine,
            location:
              typeof entry.note === 'string' && entry.note.trim()
                ? entry.note.trim().slice(0, 120)
                : STATUS_LOCATIONS[machine] || 'AMAPELS',
            completed: true,
            statusCode: machine as string | null,
          }
        }
        return {
          date: '',
          time: '',
          status: 'Order update',
          location: 'AMAPELS',
          completed: true,
          statusCode: null as string | null,
        }
      })

    if (!timeline.length && order.created_at) {
      const when = new Date(order.created_at)
      timeline.push({
        date: when.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }),
        time: when.toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' }),
        status: 'Order placed',
        location: 'AMAPELS',
        completed: true,
        statusCode: 'pending',
      })
    }

    const etaLabel = orderEtaLabel(order.delivery_eta_min_days, order.delivery_eta_max_days)

    return NextResponse.json({
      success: true,
      data: {
        orderId: order.order_number,
        status,
        estimatedDelivery: order.estimated_delivery || etaLabel,
        trackingNumber: order.tracking_number,
        currentLocation:
          typeof order.metadata?.current_location === 'string'
            ? order.metadata.current_location.slice(0, 120)
            : STATUS_LOCATIONS[status] || 'Processing',
        courierName:
          typeof order.metadata?.courier_name === 'string'
            ? order.metadata.courier_name.slice(0, 100)
            : 'AMAPELS Logistics',
        timeline,
      },
    })
  } catch (error) {
    console.error('Error tracking order:', error)
    return NextResponse.json({ error: 'Order tracking is temporarily unavailable.' }, { status: 503 })
  }
}
