// Single source of truth for order maths.
//
// Used by the cart summary, the checkout page (via the server quote), the
// checkout API, the webhook/verification path and the admin receipt. The
// server always recalculates with this module; browser-supplied amounts are
// only ever compared, never charged.

export const CURRENCY = 'NGN'
export const VAT_RATE = 0.075

export interface OrderTotals {
  subtotal: number
  /** Delivery fee from the chosen zone + option (never VATable). */
  shipping: number
  /** Server-computed discount (0 until promotions exist). */
  discount: number
  /** 7.5% VAT charged on the discounted item subtotal only. */
  tax: number
  total: number
}

export interface PricedLine {
  price: number
  quantity: number
}

export interface OrderTotalsInput {
  items?: PricedLine[]
  subtotal?: number
  deliveryFee?: number
  discount?: number
}

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

function safeNonNegative(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? roundMoney(parsed) : 0
}

function subtotalFromInput(input: OrderTotalsInput): number {
  if (Array.isArray(input.items)) {
    return roundMoney(
      input.items.reduce((sum, item) => {
        const price = Number(item?.price)
        const quantity = Math.floor(Number(item?.quantity))
        if (!Number.isFinite(price) || price < 0) return sum
        if (!Number.isFinite(quantity) || quantity < 1) return sum
        return sum + price * quantity
      }, 0)
    )
  }
  return safeNonNegative(input.subtotal)
}

/**
 * Calculate the authoritative order totals.
 *
 * - VAT is 7.5% of the item subtotal (after discount) and never applies to
 *   delivery.
 * - Delivery is only charged when there is something to deliver.
 * - Discount can never push the total below zero.
 */
export function calculateOrderTotals(input: OrderTotalsInput): OrderTotals {
  const subtotal = subtotalFromInput(input)
  const discount = Math.min(safeNonNegative(input.discount), subtotal)
  const shipping = subtotal > 0 ? safeNonNegative(input.deliveryFee) : 0
  const tax = Math.round((subtotal - discount) * VAT_RATE)
  return {
    subtotal,
    shipping,
    discount,
    tax,
    total: roundMoney(subtotal - discount + shipping + tax),
  }
}

/** Bachs wants money as a decimal string in the currency's own units. */
export function toAmountString(amount: number): string {
  return (Math.round(amount * 100) / 100).toFixed(2)
}

/** Compare a provider amount string to our naira amount, ignoring float noise. */
export function amountsMatch(providerAmount: string | number, nairaAmount: number): boolean {
  const parsed = typeof providerAmount === 'number' ? providerAmount : Number(providerAmount)
  if (!Number.isFinite(parsed)) return false
  return Math.round(parsed * 100) === Math.round(nairaAmount * 100)
}

export function formatNaira(amount: number): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: CURRENCY,
    maximumFractionDigits: 0,
  }).format(amount)
}
