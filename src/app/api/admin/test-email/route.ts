import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-guard'
import { sendOrderConfirmation, type OrderConfirmationData } from '@/lib/email'
import { getOrder } from '@/lib/supabase'
import { deliveryOptionLabel, orderEtaLabel } from '@/lib/delivery'

export const dynamic = 'force-dynamic'

/**
 * Admin-only: send a sample order confirmation to check Resend + branding.
 * Pass { "orderId": "..." } to use a real order as the preview, or
 * { "to": "you@example.com" } to choose the recipient (defaults to ADMIN_EMAIL).
 */
export async function POST(request: NextRequest) {
  const authError = requireAdmin(request)
  if (authError) return authError

  let body: { to?: string; orderId?: string } = {}
  try {
    body = await request.json()
  } catch {
    // empty body is fine
  }

  const recipient = (body.to || process.env.ADMIN_EMAIL || '').trim()
  if (!recipient) {
    return NextResponse.json(
      { error: 'No recipient. Set ADMIN_EMAIL or pass "to".' },
      { status: 400 }
    )
  }

  // Sample matches the real receipt shape: 7.5% VAT on items only, zone delivery fee, gift recipient.
  let sample: OrderConfirmationData = {
    customerName: 'AMAPELS Test',
    customerEmail: recipient,
    orderNumber: 'AMP-TEST-0001',
    items: [
      { name: 'Zulaiha Necklace', quantity: 1, price: 100000 },
      { name: 'Gift Wrap', quantity: 1, price: 2500 },
    ],
    subtotal: 102500,
    discount: 0,
    shippingCost: 3000,
    tax: 7688,
    total: 113188,
    paymentReference: 'TEST-REFERENCE-0001',
    estimatedDelivery: null as string | null,
    deliveryOptionLabel: 'Standard Delivery',
    deliveryZoneName: 'Abuja (FCT)',
    deliveryEtaLabel: '1–2 business days',
    recipientName: 'Chidi Okeke',
    recipientPhone: '08031234567',
    giftNote: 'Happy birthday from Ada',
    shippingAddress: {
      street: '12 Adetokunbo Ademola Crescent',
      city: 'Wuse II',
      area: 'Wuse II',
      landmark: 'Near Silverbird Cinema',
      state: 'FCT - Abuja',
      country: 'Nigeria',
      postalCode: '900001',
    },
  }

  if (body.orderId) {
    try {
      const order = await getOrder(body.orderId)
      if (!order) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 })
      }
      sample = {
        customerName: order.customer_name,
        customerEmail: recipient,
        orderNumber: order.order_number,
        items: (order.items || []).map((item) => ({
          name: item.name,
          quantity: item.quantity,
          price: item.price,
        })),
        subtotal: order.subtotal,
        discount: Number(order.discount_total) || 0,
        shippingCost: order.shipping_cost,
        tax: order.tax,
        total: order.total,
        paymentReference: order.payment_reference,
        estimatedDelivery: order.estimated_delivery,
        deliveryOptionLabel: deliveryOptionLabel(order.delivery_option),
        deliveryZoneName: order.delivery_zone_name || null,
        deliveryEtaLabel: orderEtaLabel(order.delivery_eta_min_days, order.delivery_eta_max_days),
        recipientName: order.recipient_name || null,
        recipientPhone: order.recipient_phone || null,
        giftNote: order.gift_note || null,
        shippingAddress: {
          street: order.shipping_address?.street || '',
          city: order.shipping_address?.city || '',
          state: order.shipping_address?.state || '',
          country: order.shipping_address?.country || '',
          postalCode: order.shipping_address?.postalCode || '',
          area: order.shipping_address?.area || order.delivery_area || '',
          landmark: order.shipping_address?.landmark || order.delivery_landmark || '',
        },
      }
    } catch (error) {
      return NextResponse.json(
        { error: `Could not load order: ${(error as Error).message}` },
        { status: 500 }
      )
    }
  }

  const result = await sendOrderConfirmation(sample)
  const provider = process.env.GMAIL_APP_PASSWORD ? 'gmail' : 'resend'
  const from = provider === 'gmail'
    ? `AMAPELS <${process.env.GMAIL_USER || 'amapelsng@gmail.com'}>`
    : process.env.EMAIL_FROM || 'AMAPELS <orders@amapelsng.com>'

  return NextResponse.json(
    { ...result, to: recipient, from, provider },
    { status: result.sent ? 200 : 503 }
  )
}
