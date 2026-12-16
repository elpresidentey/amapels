// Shared order maths so the cart, the checkout page and the server all agree.

export const CURRENCY = 'NGN'
export const FLAT_SHIPPING = 2500
export const VAT_RATE = 0.075

export interface OrderTotals {
  subtotal: number
  shipping: number
  tax: number
  total: number
}

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

export function calculateTotals(subtotal: number): OrderTotals {
  const safeSubtotal = Number.isFinite(subtotal) && subtotal > 0 ? roundMoney(subtotal) : 0
  const shipping = safeSubtotal > 0 ? FLAT_SHIPPING : 0
  const tax = Math.round(safeSubtotal * VAT_RATE)
  return {
    subtotal: safeSubtotal,
    shipping,
    tax,
    total: roundMoney(safeSubtotal + shipping + tax),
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
