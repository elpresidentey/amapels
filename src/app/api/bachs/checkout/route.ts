import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { createOrder, getProduct, updateOrderPayment, getProductImages } from '@/lib/supabase'
import { calculateTotals, CURRENCY, toAmountString } from '@/lib/pricing'
import { createBachsCheckoutSession, getBachsConfig } from '@/lib/bachs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_QUANTITY = 99
const MAX_LINES = 50

const emailIsValid = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
const phoneIsValid = (value: string) =>
  /^(\+234|234|0)?([789][01])\d{8}$/.test(value.replace(/[\s\-()]/g, ''))

function publicSiteUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return null
    return url.origin
  } catch {
    return null
  }
}

function generateReference(): string {
  return `AMP-${Date.now()}-${randomBytes(4).toString('hex').toUpperCase()}`
}

interface IncomingItem {
  productId?: unknown
  quantity?: unknown
}

interface CheckoutBody {
  customer?: {
    name?: unknown
    email?: unknown
    phone?: unknown
  }
  shippingAddress?: {
    street?: unknown
    city?: unknown
    state?: unknown
    postalCode?: unknown
    country?: unknown
  }
  items?: unknown
  marketingOptIn?: unknown
  expectedTotal?: unknown
}

export async function POST(request: NextRequest) {
  try {
    getBachsConfig()
  } catch (error) {
    console.error('Bachs is not configured:', error)
    return NextResponse.json(
      { error: 'Payments are not configured yet. Please try again later.' },
      { status: 500 }
    )
  }

  let body: CheckoutBody
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 })
  }

  const name = typeof body.customer?.name === 'string' ? body.customer.name.trim() : ''
  const email = typeof body.customer?.email === 'string' ? body.customer.email.trim().toLowerCase() : ''
  const phone = typeof body.customer?.phone === 'string' ? body.customer.phone.trim() : ''
  const address = body.shippingAddress || {}

  const street = typeof address.street === 'string' ? address.street.trim() : ''
  const city = typeof address.city === 'string' ? address.city.trim() : ''
  const state = typeof address.state === 'string' ? address.state.trim() : ''
  const postalCode = typeof address.postalCode === 'string' ? address.postalCode.trim() : ''
  const country = typeof address.country === 'string' ? address.country.trim() : ''

  const problems: string[] = []
  if (name.length < 2) problems.push('Customer name is required')
  if (!emailIsValid(email)) problems.push('A valid email address is required')
  if (!phoneIsValid(phone)) problems.push('A valid phone number is required')
  if (!street) problems.push('Street address is required')
  if (!city) problems.push('City is required')
  if (!state) problems.push('State is required')
  if (!country) problems.push('Country is required')

  const rawItems = Array.isArray(body.items) ? (body.items as IncomingItem[]) : []
  if (rawItems.length === 0) problems.push('Your bag is empty')
  if (rawItems.length > MAX_LINES) problems.push('Too many items in one order')

  if (problems.length > 0) {
    return NextResponse.json({ error: problems[0], details: problems }, { status: 400 })
  }

  // Merge duplicate product lines and validate quantities before touching the DB.
  const quantityByProduct = new Map<string, number>()
  for (const item of rawItems) {
    const productId = typeof item.productId === 'string' ? item.productId.trim() : ''
    const quantity = Math.floor(Number(item.quantity))
    if (!productId || !Number.isFinite(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      return NextResponse.json({ error: 'Each item needs a valid product and quantity' }, { status: 400 })
    }
    quantityByProduct.set(productId, (quantityByProduct.get(productId) || 0) + quantity)
  }

  // Price the order from the catalogue, never from the browser.
  let pricedItems: Array<{
    productId: string
    name: string
    price: number
    quantity: number
    image: string
  }>

  try {
    pricedItems = await Promise.all(
      Array.from(quantityByProduct.entries()).map(async ([productId, quantity]) => {
        const product = await getProduct(productId)
        if (!product) throw new Error('Product not found')

        if (product.available === false || product.stock === 0) {
          throw new Error(`${product.name} is no longer available`)
        }
        if (product.stock !== null && product.stock < quantity) {
          throw new Error(`Only ${product.stock} of ${product.name} left in stock`)
        }

        const price = Number(product.price)
        if (!Number.isFinite(price) || price < 0) {
          throw new Error(`${product.name} does not have a valid price`)
        }

        return {
          productId: product.id,
          name: product.name,
          price,
          quantity,
          image: getProductImages(product)[0] || '',
        }
      })
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    const clientSafe =
      message.endsWith('is no longer available') ||
      message.startsWith('Only ') ||
      message.endsWith('does not have a valid price')
    return NextResponse.json(
      { error: clientSafe ? message : 'One of the items in your bag is no longer available.' },
      { status: 409 }
    )
  }

  const subtotal = pricedItems.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const totals = calculateTotals(subtotal)

  const expectedTotal = Number(body.expectedTotal)
  if (Number.isFinite(expectedTotal) && Math.abs(expectedTotal - totals.total) > 0.5) {
    return NextResponse.json(
      {
        error: 'Your bag total changed. Please review it before paying.',
        code: 'PRICE_CHANGED',
        totals,
        items: pricedItems.map((item) => ({ productId: item.productId, price: item.price })),
      },
      { status: 409 }
    )
  }

  const reference = generateReference()
  const marketingOptIn = body.marketingOptIn === true

  let order
  try {
    order = await createOrder({
      customer_name: name,
      customer_email: email,
      customer_phone: phone,
      items: pricedItems,
      shipping_address: { street, city, state, postalCode, country },
      payment_reference: reference,
      payment_status: 'pending',
      status: 'pending',
      subtotal: totals.subtotal,
      shipping_cost: totals.shipping,
      tax: totals.tax,
      total: totals.total,
      tracking_number: null,
      estimated_delivery: null,
      metadata: {
        payment_provider: 'bachs',
        marketingOptIn,
        bachs_reference: reference,
        bachs_checkout_id: null,
      },
    })
  } catch (error) {
    console.error('Could not create pending order:', error)
    return NextResponse.json({ error: 'Could not start your order. Please try again.' }, { status: 500 })
  }

  const siteUrl = publicSiteUrl()
  const idempotencyKey = `checkout-${order.id}`

  try {
    const session = await createBachsCheckoutSession(
      {
        pricing: { currency: CURRENCY, amount: toAmountString(totals.total) },
        customer: { email, name, ...(phone ? { phone_number: phone } : {}) },
        reference,
        metadata: {
          order_id: order.id,
          order_number: order.order_number,
        },
        ...(siteUrl
          ? {
              success_url: `${siteUrl}/checkout/complete`,
              cancel_url: `${siteUrl}/cart`,
            }
          : {}),
      },
      idempotencyKey
    )

    try {
      await updateOrderPayment(order.id, {
        metadata: {
          ...(order.metadata || {}),
          bachs_checkout_id: session.checkout_id,
          bachs_checkout_url: session.checkout_url,
          bachs_expires_at: session.expires_at || null,
        },
      })
    } catch (metadataError) {
      // The webhook can still match by reference, so this is not fatal.
      console.error('Could not save Bachs checkout id on order:', metadataError)
    }

    return NextResponse.json({
      success: true,
      checkoutId: session.checkout_id,
      checkoutUrl: session.checkout_url,
      orderNumber: order.order_number,
      reference,
      totals,
    })
  } catch (error) {
    console.error('Could not create Bachs checkout session:', error)

    try {
      await updateOrderPayment(order.id, {
        payment_status: 'failed',
        metadata: {
          ...(order.metadata || {}),
          bachs_error: error instanceof Error ? error.message : 'Unknown Bachs error',
        },
      })
    } catch (updateError) {
      console.error('Could not mark order as failed after checkout error:', updateError)
    }

    return NextResponse.json(
      { error: 'Could not open the secure payment window. Please try again.' },
      { status: 502 }
    )
  }
}
