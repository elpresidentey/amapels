import { NextResponse } from 'next/server'
import { getSessionFromCookies } from '@/lib/customer-session'
import { supabase } from '@/lib/supabase'
import { normalizeFulfilmentStatus } from '@/lib/orderPayments'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const session = getSessionFromCookies()
    if (!session?.email) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const { data: orders, error } = await supabase
      .from('orders')
      .select('*')
      .eq('customer_email', session.email)
      .order('created_at', { ascending: false })
      .limit(50)

    if (error) throw error

    const transformed = (orders || []).map((order: Record<string, any>) => ({
      id: order.id,
      orderNumber: order.order_number,
      customerName: order.customer_name,
      customerEmail: order.customer_email,
      items: order.items,
      total: order.total,
      subtotal: order.subtotal,
      shippingCost: order.shipping_cost,
      discountTotal: Number(order.discount_total) || 0,
      tax: order.tax,
      status: normalizeFulfilmentStatus(order.status) || order.status,
      paymentStatus: order.payment_status,
      paymentReference: order.payment_reference,
      shippingAddress: order.shipping_address,
      deliveryZoneName: order.delivery_zone_name || null,
      deliveryOption: order.delivery_option || null,
      recipientName: order.recipient_name || null,
      giftNote: order.gift_note || null,
      trackingNumber: order.tracking_number,
      estimatedDelivery: order.estimated_delivery || null,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
    }))

    return NextResponse.json({ orders: transformed })
  } catch (error) {
    console.error('Customer orders error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}