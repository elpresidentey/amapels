// Server-side checkout helpers shared by the quote and Bachs checkout routes.
//
// Everything here is authoritative: quantities are merged, products are
// re-priced from Supabase, and delivery fees come from the zone module. The
// browser only ever supplies product ids, quantities and the chosen option.

import { randomBytes } from 'crypto'
import { getProduct, getProductImages } from './supabase'
import { calculateOrderTotals, type OrderTotals } from './pricing'
import {
  findDeliveryOption,
  normalizeState,
  type DeliveryOptionQuote,
  type DeliveryQuote,
} from './delivery'
import {
  MAX_AREA_LENGTH,
  MAX_CHECKOUT_LINES,
  MAX_CHECKOUT_QUANTITY,
  MAX_GIFT_NOTE_LENGTH,
  MAX_LANDMARK_LENGTH,
  MAX_STREET_LENGTH,
  cleanGiftNote,
  cleanLine,
  emailIsValid,
  phoneIsValid,
} from './checkoutRules'

export * from './checkoutRules'

export class CheckoutError extends Error {
  status: number
  code?: string
  details?: string[]

  constructor(message: string, status = 400, options?: { code?: string; details?: string[] }) {
    super(message)
    this.name = 'CheckoutError'
    this.status = status
    this.code = options?.code
    this.details = options?.details
  }
}

export interface CheckoutPricedItem {
  productId: string
  name: string
  price: number
  quantity: number
  image: string
}

// ---------------------------------------------------------------------------
// Items: parse, merge, re-price from the catalogue
// ---------------------------------------------------------------------------

interface IncomingItem {
  productId?: unknown
  quantity?: unknown
}

/**
 * Merge duplicate product lines and validate quantities.
 * Throws CheckoutError(400, INVALID_ITEMS) on bad input.
 */
export function parseCheckoutItems(raw: unknown): Map<string, number> {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new CheckoutError('Your bag is empty', 400, { code: 'EMPTY_BAG' })
  }
  if (raw.length > MAX_CHECKOUT_LINES) {
    throw new CheckoutError('Too many items in one order', 400, { code: 'TOO_MANY_ITEMS' })
  }

  const quantityByProduct = new Map<string, number>()
  for (const entry of raw as IncomingItem[]) {
    const productId =
      entry && typeof entry.productId === 'string' ? entry.productId.trim() : ''
    const quantity = Math.floor(Number(entry?.quantity))
    if (
      !productId ||
      !Number.isFinite(quantity) ||
      quantity < 1 ||
      quantity > MAX_CHECKOUT_QUANTITY
    ) {
      throw new CheckoutError('Each item needs a valid product and quantity', 400, {
        code: 'INVALID_ITEMS',
      })
    }
    const merged = (quantityByProduct.get(productId) || 0) + quantity
    if (merged > MAX_CHECKOUT_QUANTITY) {
      throw new CheckoutError(
        `You can order at most ${MAX_CHECKOUT_QUANTITY} of one item`,
        400,
        { code: 'INVALID_ITEMS' }
      )
    }
    quantityByProduct.set(productId, merged)
  }

  return quantityByProduct
}

/**
 * Price merged quantities from the Supabase catalogue, never from the browser.
 * Availability / stock / price problems throw CheckoutError(409).
 */
export async function priceCheckoutItems(
  quantityByProduct: Map<string, number>
): Promise<CheckoutPricedItem[]> {
  const entries = Array.from(quantityByProduct.entries())
  if (entries.length === 0) {
    throw new CheckoutError('Your bag is empty', 400, { code: 'EMPTY_BAG' })
  }

  let priced: CheckoutPricedItem[]
  try {
    priced = await Promise.all(
      entries.map(async ([productId, quantity]) => {
        const product = await getProduct(productId)
        if (!product) {
          throw new CheckoutError(
            'One of the items in your bag is no longer available.',
            409,
            { code: 'ITEM_UNAVAILABLE' }
          )
        }
        if (product.available === false || product.stock === 0) {
          throw new CheckoutError(`${product.name} is no longer available`, 409, {
            code: 'ITEM_UNAVAILABLE',
          })
        }
        if (product.stock !== null && product.stock !== undefined && product.stock < quantity) {
          throw new CheckoutError(
            `Only ${product.stock} of ${product.name} left in stock`,
            409,
            { code: 'INSUFFICIENT_STOCK' }
          )
        }
        const price = Number(product.price)
        if (!Number.isFinite(price) || price < 0) {
          throw new CheckoutError(
            `${product.name} does not have a valid price`,
            409,
            { code: 'INVALID_PRICE' }
          )
        }
        return {
          productId: product.id,
          name: product.name,
          price,
          quantity,
          image: getProductImages(product)[0] || '',
        } satisfies CheckoutPricedItem
      })
    )
  } catch (error) {
    if (error instanceof CheckoutError) throw error
    console.error('Could not price checkout items:', error)
    throw new CheckoutError(
      'One of the items in your bag is no longer available.',
      409,
      { code: 'ITEM_UNAVAILABLE' }
    )
  }

  return priced
}

export async function priceBag(rawItems: unknown): Promise<CheckoutPricedItem[]> {
  return priceCheckoutItems(parseCheckoutItems(rawItems))
}

// ---------------------------------------------------------------------------
// Quote payload (shared by /api/checkout/quote and /api/bachs/checkout)
// ---------------------------------------------------------------------------

export interface CheckoutQuoteOption extends DeliveryOptionQuote {
  totals: OrderTotals
}

export interface CheckoutQuotePayload {
  items: CheckoutPricedItem[]
  /** Item totals before delivery: subtotal, discount, VAT and item total. */
  pricing: OrderTotals
  state: string
  zone: { id: string; name: string }
  options: CheckoutQuoteOption[]
}

export function buildQuotePayload(
  items: CheckoutPricedItem[],
  quote: DeliveryQuote
): CheckoutQuotePayload {
  return {
    items,
    pricing: calculateOrderTotals({ items, deliveryFee: 0 }),
    state: quote.state,
    zone: quote.zone,
    options: quote.options.map((option) => ({
      ...option,
      totals: calculateOrderTotals({ items, deliveryFee: option.fee }),
    })),
  }
}

/** Pick the requested delivery option or throw a clear 400/422. */
export function selectQuoteOption(
  quote: DeliveryQuote,
  requested: unknown
): DeliveryOptionQuote {
  const code = requested === 'express' ? 'express' : requested === 'standard' ? 'standard' : null
  if (!code) {
    throw new CheckoutError('Choose a delivery option', 400, {
      code: 'INVALID_DELIVERY_OPTION',
    })
  }
  const option = findDeliveryOption(quote, code)
  if (!option) {
    throw new CheckoutError('Express delivery is not available for this state', 422, {
      code: 'OPTION_UNAVAILABLE',
    })
  }
  return option
}

// ---------------------------------------------------------------------------
// Checkout body parsing
// ---------------------------------------------------------------------------

export interface ParsedCustomer {
  name: string
  email: string
  phone: string
}

export interface ParsedAddress {
  street: string
  area: string
  landmark: string
  state: string
  postalCode: string
  country: string
}

export interface ParsedRecipient {
  isGift: boolean
  name: string
  phone: string
  giftNote: string
}

export function parseCustomer(raw: unknown): ParsedCustomer {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const name = cleanLine(source.name)
  const email = cleanLine(source.email).toLowerCase()
  const phone = cleanLine(source.phone)

  const problems: string[] = []
  if (name.length < 2) problems.push('Full name is required')
  if (name.length > 120) problems.push('Name is too long')
  if (!emailIsValid(email)) problems.push('A valid email address is required')
  if (!phoneIsValid(phone)) problems.push('A valid Nigerian phone number is required')

  if (problems.length > 0) {
    throw new CheckoutError(problems[0], 400, { code: 'INVALID_CUSTOMER', details: problems })
  }
  return { name, email, phone }
}

export function parseAddress(raw: unknown): ParsedAddress {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const street = cleanLine(source.street)
  // `area` is the new field; older clients sent `city`.
  const area = cleanLine(source.area) || cleanLine(source.city)
  const landmark = cleanLine(source.landmark)
  const rawState = cleanLine(source.state)
  const state = normalizeState(rawState)
  const postalCode = cleanLine(source.postalCode)
  const country = cleanLine(source.country) || 'Nigeria'

  const problems: string[] = []
  if (street.length < 3) problems.push('Street address is required')
  if (street.length > MAX_STREET_LENGTH) problems.push('Street address is too long')
  if (area.length < 2) problems.push('Area or locality is required')
  if (area.length > MAX_AREA_LENGTH) problems.push('Area is too long')
  if (landmark.length > MAX_LANDMARK_LENGTH) problems.push('Landmark is too long')
  if (!state) problems.push('Choose a valid delivery state')
  if (postalCode.length > 20) problems.push('Postal code is too long')
  if (country.length > 60) problems.push('Country is too long')

  if (problems.length > 0 || !state) {
    throw new CheckoutError(problems[0] || 'Invalid delivery address', 400, {
      code: 'INVALID_ADDRESS',
      details: problems,
    })
  }

  return {
    street,
    area,
    landmark,
    state,
    postalCode,
    country,
  }
}

export function parseRecipient(raw: {
  recipient?: unknown
  isGift?: unknown
  giftNote?: unknown
}): ParsedRecipient {
  const source = (raw.recipient && typeof raw.recipient === 'object'
    ? raw.recipient
    : {}) as Record<string, unknown>
  const recipientName = cleanLine(source.name)
  const recipientPhone = cleanLine(source.phone)
  const giftNote = cleanGiftNote(raw.giftNote)
  const wantsGift =
    raw.isGift === true || recipientName.length > 0 || recipientPhone.length > 0 || giftNote.length > 0

  if (!wantsGift) {
    return { isGift: false, name: '', phone: '', giftNote: '' }
  }

  const problems: string[] = []
  if (recipientName.length < 2) problems.push("Recipient's name is required for gift orders")
  if (recipientName.length > 120) problems.push("Recipient's name is too long")
  if (!phoneIsValid(recipientPhone)) {
    problems.push("A valid recipient phone number is required for gift orders")
  }
  if (giftNote.length > MAX_GIFT_NOTE_LENGTH) {
    problems.push(`Gift note must be ${MAX_GIFT_NOTE_LENGTH} characters or fewer`)
  }
  if (problems.length > 0) {
    throw new CheckoutError(problems[0], 400, { code: 'INVALID_RECIPIENT', details: problems })
  }

  return { isGift: true, name: recipientName, phone: recipientPhone, giftNote }
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

/** Public origin for Bachs redirect URLs. Localhost URLs are ignored. */
export function publicSiteUrl(): string | null {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : '') ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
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

export function generateReference(): string {
  return `AMP-${Date.now()}-${randomBytes(4).toString('hex').toUpperCase()}`
}
