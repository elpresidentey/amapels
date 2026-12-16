// Server-side Bachs (bachs.io) API client.
//
// The secret key never reaches the browser: checkout sessions are created here
// and the browser only receives the hosted `checkout_url`.
//
// Sandbox keys (`sk_sandbox_...`) talk to sandbox-api.bachs.io, live keys
// (`sk_live_...`) to api.bachs.io. Everything else is identical.

import { createHmac, timingSafeEqual } from 'crypto'

const SANDBOX_API = 'https://sandbox-api.bachs.io'
const LIVE_API = 'https://api.bachs.io'
const REQUEST_TIMEOUT_MS = 20_000

export class BachsConfigError extends Error {}
export class BachsApiError extends Error {
  status: number
  code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'BachsApiError'
    this.status = status
    this.code = code
  }
}

export interface BachsCustomerInput {
  email: string
  name?: string
  phone_number?: string
}

export interface BachsPricing {
  currency: string
  amount: string
}

export interface CreateBachsCheckoutInput {
  pricing: BachsPricing
  customer?: BachsCustomerInput
  reference?: string
  metadata?: Record<string, string>
  success_url?: string
  cancel_url?: string
}

export interface BachsCheckoutSession {
  checkout_id: string
  checkout_url?: string
  status: 'open' | 'completed' | 'expired' | 'cancelled' | string
  payment_status?: string | null
  amount?: string | null
  currency?: string | null
  reference?: string | null
  metadata?: Record<string, string> | null
  customer_details?: { email?: string | null; name?: string | null } | null
  charge?: {
    id?: string | null
    payment_id?: string | null
    status?: string | null
    amount?: string | null
    currency?: string | null
  } | null
  expires_at?: string | null
  created_at?: string | null
}

interface BachsConfig {
  apiKey: string
  baseUrl: string
  environment: 'sandbox' | 'live'
}

export function getBachsConfig(): BachsConfig {
  const apiKey = process.env.BACHS_API_KEY?.trim()
  if (!apiKey) {
    throw new BachsConfigError('BACHS_API_KEY is not set')
  }

  const environment = apiKey.startsWith('sk_sandbox_')
    ? 'sandbox'
    : apiKey.startsWith('sk_live_')
      ? 'live'
      : null

  if (!environment) {
    throw new BachsConfigError('BACHS_API_KEY must start with sk_sandbox_ or sk_live_')
  }

  return {
    apiKey,
    environment,
    baseUrl: process.env.BACHS_API_BASE_URL?.trim() || (environment === 'sandbox' ? SANDBOX_API : LIVE_API),
  }
}

async function bachsRequest<T>(
  path: string,
  init: RequestInit = {},
  idempotencyKey?: string
): Promise<T> {
  const { apiKey, baseUrl } = getBachsConfig()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        ...(init.headers || {}),
      },
    })

    const text = await response.text()
    let body: any = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = null
    }

    if (!response.ok) {
      const message =
        body?.message ||
        body?.error?.message ||
        body?.error ||
        `Bachs request failed with status ${response.status}`
      throw new BachsApiError(
        typeof message === 'string' ? message : 'Bachs request failed',
        response.status,
        body?.error_code || body?.code
      )
    }

    return (body ?? {}) as T
  } catch (error) {
    if (error instanceof BachsApiError || error instanceof BachsConfigError) {
      throw error
    }
    if (error instanceof Error && error.name === 'AbortError') {
      throw new BachsApiError('Bachs did not respond in time', 504)
    }
    throw new BachsApiError(
      error instanceof Error ? error.message : 'Could not reach Bachs',
      502
    )
  } finally {
    clearTimeout(timeout)
  }
}

export async function createBachsCheckoutSession(
  input: CreateBachsCheckoutInput,
  idempotencyKey: string
): Promise<BachsCheckoutSession> {
  const session = await bachsRequest<BachsCheckoutSession>(
    '/v1/checkout-sessions',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    idempotencyKey
  )

  if (!session?.checkout_id || !session?.checkout_url) {
    throw new BachsApiError('Bachs returned an incomplete checkout session', 502)
  }

  return session
}

export async function retrieveBachsCheckoutSession(
  checkoutId: string
): Promise<BachsCheckoutSession> {
  if (!checkoutId.trim()) {
    throw new BachsApiError('checkout_id is required', 400)
  }

  return bachsRequest<BachsCheckoutSession>(
    `/v1/checkout-sessions/${encodeURIComponent(checkoutId.trim())}`,
    { method: 'GET' }
  )
}

/** True when the session was paid in full (or needs no payment). */
export function checkoutSessionIsPaid(session: BachsCheckoutSession): boolean {
  if (session.status !== 'completed') return false
  return session.payment_status === 'paid' || session.payment_status === 'succeeded'
}

/**
 * Verify a Bachs webhook delivery.
 *
 * Accepts `X-Bachs-Signature-V2` (`t=...,v1=...`, possibly several `v1`
 * values during secret rotation) and falls back to the legacy
 * `X-Bachs-Timestamp` + `X-Bachs-Signature` pair. The HMAC is always computed
 * over `"{timestamp}.{raw_body}"`, so the body must be read as raw text.
 */
export function verifyBachsWebhookSignature(
  rawBody: string,
  headers: Headers,
  secret: string,
  toleranceSeconds = 300
): boolean {
  if (!secret) return false

  let timestamp: string | null = null
  const signatures: string[] = []

  const v2 = headers.get('x-bachs-signature-v2')
  if (v2) {
    for (const part of v2.split(',')) {
      const index = part.indexOf('=')
      if (index === -1) continue
      const key = part.slice(0, index).trim()
      const value = part.slice(index + 1).trim()
      if (!value) continue
      if (key === 't') timestamp = value
      if (key === 'v1') signatures.push(value)
    }
  }

  if (!timestamp || signatures.length === 0) {
    timestamp = headers.get('x-bachs-timestamp')
    const legacy = headers.get('x-bachs-signature')
    if (legacy) signatures.push(legacy.trim())
  }

  if (!timestamp || signatures.length === 0) return false

  const timestampNumber = Number(timestamp)
  if (!Number.isFinite(timestampNumber)) return false
  if (Math.abs(Date.now() / 1000 - timestampNumber) > toleranceSeconds) return false

  const expected = createHmac('sha256', secret)
    .update(`${timestampNumber}.${rawBody}`, 'utf8')
    .digest('hex')

  const expectedBuffer = Buffer.from(expected, 'utf8')

  return signatures.some((candidate) => {
    const candidateBuffer = Buffer.from(candidate, 'utf8')
    if (candidateBuffer.length !== expectedBuffer.length) return false
    try {
      return timingSafeEqual(expectedBuffer, candidateBuffer)
    } catch {
      return false
    }
  })
}
