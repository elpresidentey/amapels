import { NextRequest, NextResponse } from 'next/server'
import { checkApiRateLimit } from '@/lib/apiRateLimit'
import { normalizeState } from '@/lib/delivery'
import { requireDeliveryQuote, NoDeliveryZoneError } from '@/lib/deliveryRates'
import { buildQuotePayload, priceBag, CheckoutError } from '@/lib/checkout'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/checkout/quote
 *
 * Body: { items: [{ productId, quantity }], state: string }
 *
 * Returns the server-priced bag, the matching delivery zone and each delivery
 * option with its fee, ETA and full order totals. The browser uses this for the
 * summary only; /api/bachs/checkout recalculates everything again.
 */
export async function POST(request: NextRequest) {
  const rate = await checkApiRateLimit(request, 'checkout-quote', 240, 60_000)
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many quote requests. Please wait a moment and try again.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
    )
  }

  let body: { items?: unknown; state?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 })
  }

  const state = normalizeState(typeof body.state === 'string' ? body.state : '')
  if (!state) {
    return NextResponse.json(
      { error: 'Choose a valid delivery state', code: 'INVALID_STATE' },
      { status: 400 }
    )
  }

  let items
  try {
    items = await priceBag(body.items)
  } catch (error) {
    if (error instanceof CheckoutError) {
      return NextResponse.json(
        { error: error.message, code: error.code || 'CHECKOUT_ERROR' },
        { status: error.status }
      )
    }
    console.error('Checkout quote failed while pricing items:', error)
    return NextResponse.json(
      { error: 'Could not price your bag right now. Please try again.' },
      { status: 500 }
    )
  }

  try {
    const quote = await requireDeliveryQuote(state)
    return NextResponse.json(
      { success: true, ...buildQuotePayload(items, quote) },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (error) {
    if (error instanceof NoDeliveryZoneError) {
      return NextResponse.json(
        { error: error.message, code: error.code, state: error.state },
        { status: 422 }
      )
    }
    console.error('Checkout quote failed while loading delivery zones:', error)
    return NextResponse.json(
      { error: 'Could not calculate delivery right now. Please try again.' },
      { status: 500 }
    )
  }
}
