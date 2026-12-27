// Pure checkout rules shared by the browser (form validation + store) and the
// server (API validation). No server-only imports allowed in this file.

export const MAX_CHECKOUT_QUANTITY = 99
export const MAX_CHECKOUT_LINES = 50
export const MAX_GIFT_NOTE_LENGTH = 300
export const MAX_STREET_LENGTH = 200
export const MAX_AREA_LENGTH = 120
export const MAX_LANDMARK_LENGTH = 200
export const CHECKOUT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,100}$/

export const emailIsValid = (value: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254

export const phoneIsValid = (value: string): boolean =>
  /^(\+234|234|0)?([789][01])\d{8}$/.test(value.replace(/[\s\-()]/g, ''))

/** Trim + collapse whitespace, return '' for non-strings. */
export function cleanLine(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim()
}

/** Gift notes keep line breaks but lose leading/trailing blank space. */
export function cleanGiftNote(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim()
}

export function isValidCheckoutToken(value: unknown): value is string {
  return typeof value === 'string' && CHECKOUT_TOKEN_PATTERN.test(value)
}

/** Invalid tokens are ignored rather than failing the checkout. */
export function normalizeCheckoutToken(value: unknown): string | null {
  return isValidCheckoutToken(value) ? value : null
}

/** Parse the expected total the browser reviewed (optional). */
export function parseExpectedTotal(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return null
  return parsed
}

/** Opaque token identifying one browser checkout attempt. */
export function createCheckoutToken(): string {
  const cryptoObject = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') {
    return `chk_${cryptoObject.randomUUID()}`
  }
  return `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`
}
