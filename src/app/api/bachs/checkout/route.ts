import { NextRequest, NextResponse } from 'next/server'
import {
  createOrder,
  updateOrderPayment,
  abandonPendingOrdersForToken,
} from '@/lib/supabase'
import { calculateOrderTotals, CURRENCY, toAmountString, type OrderTotals } from '@/lib/pricing'
import { createBachsCheckoutSession, getBachsConfig } from '@/lib/bachs'
import { checkApiRateLimit } from '@/lib/apiRateLimit'
import {
  CheckoutError,
  buildQuotePayload,
  generateReference,
  normalizeCheckoutToken,
  parseAddress,
  parseCheckoutItems,
  parseCustomer,
  parseExpectedTotal,
  parseRecipient,
  priceCheckoutItems,
  publicSiteUrl,
  selectQuoteOption,
  type CheckoutPricedItem,
  type ParsedAddress,
  type ParsedCustomer,
  type ParsedRecipient,
} from '@/lib/checkout'
import { requireDeliveryQuote, NoDeliveryZoneError } from '@/lib/deliveryRates'
import type { DeliveryQuote, DeliveryOptionQuote } from '@/lib/delivery'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface CheckoutBody {
  customer?: { name?: unknown; email?: unknown; phone?: unknown } | null
  shippingAddress?: {
    street?: unknown
    area?: unknown
    city?: unknown
    landmark?: unknown
    state?: unknown
    postalCode?: unknown
    country?: unknown
  } | null
  recipient?: { name?: unknown; phone?: unknown } | null
  isGift?: unknown
  giftNote?: unknown
  items?: unknown
  deliveryOption?: unknown
  marketingOptIn?: unknown
  expectedTotal?: unknown
  checkoutToken?: unknown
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

  const rate = await checkApiRateLimit(request, 'bachs-checkout', 60, 10 * 60 * 1000)
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many checkout attempts. Please wait a few minutes and try again.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
    )
  }

  let body: CheckoutBody
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 })
  }

  // -------------------------------------------------------------------------
  // 1. Validate everything the customer typed (collect all problems at once).
  // -------------------------------------------------------------------------
  const problems: string[] = []
  let customer: ParsedCustomer | null = null
  let address: ParsedAddress | null = null
  let recipient: ParsedRecipient | null = null
  let quantityByProduct: Map<string, number> | null = null

  try {
    customer = parseCustomer(body.customer)
  } catch (error) {
    if (!(error instanceof CheckoutError)) throw error
    problems.push(...(error.details?.length ? error.details : [error.message]))
  }

  try {
    address = parseAddress(body.shippingAddress)
  } catch (error) {
    if (!(error instanceof CheckoutError)) throw error
    problems.push(...(error.details?.length ? error.details : [error.message]))
  }

  try {
    recipient = parseRecipient({
      recipient: body.recipient,
      isGift: body.isGift,
      giftNote: body.giftNote,
    })
  } catch (error) {
    if (!(error instanceof CheckoutError)) throw error
    problems.push(...(error.details?.length ? error.details : [error.message]))
  }

  try {
    quantityByProduct = parseCheckoutItems(body.items)
  } catch (error) {
    if (!(error instanceof CheckoutError)) throw error
    problems.push(error.message)
  }

  if (problems.length > 0 || !customer || !address || !recipient || !quantityByProduct) {
    return NextResponse.json(
      {
        error: problems[0] || 'Please check your checkout details',
        details: problems,
        code: 'INVALID_CHECKOUT',
      },
      { status: 400 }
    )
  }

  // -------------------------------------------------------------------------
  // 2. Server-side pricing: catalogue items + zone delivery fee + VAT.
  //    Browser prices, fees and totals are never used.
  // -------------------------------------------------------------------------
  let pricedItems: CheckoutPricedItem[]
  try {
    pricedItems = await priceCheckoutItems(quantityByProduct)
  } catch (error) {
    if (error instanceof CheckoutError) {
      return NextResponse.json(
        { error: error.message, code: error.code || 'ITEM_UNAVAILABLE' },
        { status: error.status }
      )
    }
    console.error('Checkout pricing failed:', error)
    return NextResponse.json(
      { error: 'One of the items in your bag is no longer available.' },
      { status: 409 }
    )
  }

  let quote: DeliveryQuote
  try {
    quote = await requireDeliveryQuote(address.state)
  } catch (error) {
    if (error instanceof NoDeliveryZoneError) {
      return NextResponse.json(
        { error: error.message, code: error.code, state: error.state },
        { status: 422 }
      )
    }
    console.error('Could not resolve delivery zone:', error)
    return NextResponse.json(
      { error: 'Could not calculate delivery right now. Please try again.' },
      { status: 500 }
    )
  }

  let option: DeliveryOptionQuote
  try {
    option = selectQuoteOption(quote, body.deliveryOption)
  } catch (error) {
    if (error instanceof CheckoutError) {
      return NextResponse.json(
        { error: error.message, code: error.code || 'INVALID_DELIVERY_OPTION' },
        { status: error.status }
      )
    }
    throw error
  }

  const totals: OrderTotals = calculateOrderTotals({
    items: pricedItems,
    deliveryFee: option.fee,
  })

  // -------------------------------------------------------------------------
  // 3. Make sure the total the customer reviewed is still the total we charge.
  // -------------------------------------------------------------------------
  const expectedTotal = parseExpectedTotal(body.expectedTotal)
  if (expectedTotal !== null && Math.abs(expectedTotal - totals.total) > 0.5) {
    return NextResponse.json(
      {
        error: 'Your order total changed. Please review it before paying.',
        code: 'PRICE_CHANGED',
        totals,
        selectedOption: option.code,
        selectedTotals: totals,
        quote: buildQuotePayload(pricedItems, quote),
        items: pricedItems.map((item) => ({ productId: item.productId, price: item.price })),
      },
      { status: 409 }
    )
  }

  // -------------------------------------------------------------------------
  // 4. Create the pending order snapshot, superseding older attempts from this
  //    browser session (e.g. the customer went back and edited the address).
  // -------------------------------------------------------------------------
  const reference = generateReference()
  const marketingOptIn = body.marketingOptIn === true
  const checkoutToken = normalizeCheckoutToken(body.checkoutToken)
  const nowIso = new Date().toISOString()

  if (checkoutToken) {
    try {
      await abandonPendingOrdersForToken(checkoutToken)
    } catch (error) {
      // Older databases without the checkout_token column would already have
      // failed migration checks; log and continue so checkout is not blocked.
      console.error('Could not supersede previous checkout attempts:', error)
    }
  }

  let order
  try {
    order = await createOrder({
      customer_name: customer.name,
      customer_email: customer.email,
      customer_phone: customer.phone,
      items: pricedItems,
      shipping_address: {
        street: address.street,
        area: address.area,
        city: address.area,
        landmark: address.landmark,
        state: address.state,
        postalCode: address.postalCode,
        country: address.country,
      },
      payment_reference: reference,
      payment_status: 'pending',
      status: 'pending',
      subtotal: totals.subtotal,
      shipping_cost: totals.shipping,
      tax: totals.tax,
      total: totals.total,
      tracking_number: null,
      estimated_delivery: null,
      recipient_name: recipient.isGift ? recipient.name : null,
      recipient_phone: recipient.isGift ? recipient.phone : null,
      gift_note: recipient.isGift && recipient.giftNote ? recipient.giftNote : null,
      delivery_zone_id: quote.zone.id,
      delivery_zone_name: quote.zone.name,
      delivery_option: option.code,
      delivery_eta_min_days: option.etaMinDays,
      delivery_eta_max_days: option.etaMaxDays,
      delivery_area: address.area,
      delivery_landmark: address.landmark || null,
      discount_total: totals.discount,
      checkout_token: checkoutToken,
      metadata: {
        payment_provider: 'bachs',
        marketingOptIn,
        bachs_reference: reference,
        bachs_checkout_id: null,
        delivery_zone_name: quote.zone.name,
        delivery_option: option.code,
        delivery_option_label: option.label,
        delivery_fee: option.fee,
        delivery_eta: option.etaLabel,
        delivery_area: address.area,
        is_gift: recipient.isGift,
        timeline: [{ status: 'pending', at: nowIso, note: 'Order placed' }],
      },
    })
  } catch (error) {
    console.error('Could not create pending order:', error)
    return NextResponse.json(
      { error: 'Could not start your order. Please try again.' },
      { status: 500 }
    )
  }

  // -------------------------------------------------------------------------
  // 5. Create the Bachs checkout session for the server-calculated total.
  // -------------------------------------------------------------------------
  const siteUrl = publicSiteUrl()
  const idempotencyKey = `checkout-${order.id}`

  try {
    const session = await createBachsCheckoutSession(
      {
        pricing: { currency: CURRENCY, amount: toAmountString(totals.total) },
        customer: {
          email: customer.email,
          name: customer.name,
          ...(customer.phone ? { phone_number: customer.phone } : {}),
        },
        reference,
        metadata: {
          order_id: order.id,
          order_number: order.order_number,
        },
        ...(siteUrl
          ? {
              success_url: `${siteUrl}/checkout/complete?reference=${encodeURIComponent(reference)}`,
              cancel_url: `${siteUrl}/checkout`,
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
      delivery: {
        zoneId: quote.zone.id,
        zoneName: quote.zone.name,
        option: option.code,
        optionLabel: option.label,
        fee: option.fee,
        etaMinDays: option.etaMinDays,
        etaMaxDays: option.etaMaxDays,
        etaLabel: option.etaLabel,
      },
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
