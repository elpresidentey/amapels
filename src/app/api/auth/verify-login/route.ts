import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { checkApiRateLimit } from '@/lib/apiRateLimit'
import { createSessionCookie } from '@/lib/customer-session'
import {
  consumeLoginChallenge,
  getActiveLoginChallenge,
  incrementLoginAttempts,
  MAX_LOGIN_ATTEMPTS,
} from '@/lib/loginChallenges'

export const dynamic = 'force-dynamic'

function hashCode(email: string, code: string, secret: string) {
  return crypto.createHmac('sha256', secret).update(`${email}\0${code}`).digest('hex')
}

export async function POST(request: NextRequest) {
  try {
    const rate = await checkApiRateLimit(request, 'customer-login-verify', 20, 10 * 60 * 1000)
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many verification attempts. Please try again shortly.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      )
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
    }

    const input = body as { email?: unknown; code?: unknown }
    const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''
    const code = typeof input?.code === 'string' ? input.code.trim() : ''
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{8}$/.test(code)) {
      return NextResponse.json({ error: 'The code is invalid or expired. Request a new code and try again.' }, { status: 400 })
    }

    const secret = process.env.JWT_SECRET
    if (!secret) {
      console.error('Customer sign-in is unavailable: JWT_SECRET is not configured')
      return NextResponse.json({ error: 'Sign-in is temporarily unavailable.' }, { status: 503 })
    }

    const challenge = await getActiveLoginChallenge(email)
    if (!challenge || challenge.attempts >= MAX_LOGIN_ATTEMPTS) {
      return NextResponse.json({ error: 'The code is invalid or expired. Request a new code and try again.' }, { status: 400 })
    }

    const submittedHash = hashCode(email, code, secret)
    const expected = Buffer.from(challenge.code_hash, 'hex')
    const submitted = Buffer.from(submittedHash, 'hex')
    if (expected.length !== submitted.length || !crypto.timingSafeEqual(expected, submitted)) {
      await incrementLoginAttempts(email, challenge.code_hash, challenge.attempts)
      return NextResponse.json({ error: 'The code is invalid or expired. Request a new code and try again.' }, { status: 400 })
    }

    const consumed = await consumeLoginChallenge(email, submittedHash)
    if (!consumed) {
      return NextResponse.json({ error: 'The code is invalid or expired. Request a new code and try again.' }, { status: 400 })
    }

    const cookie = createSessionCookie(email, consumed.name)
    const response = NextResponse.json({
      success: true,
      user: { email, name: consumed.name },
    })
    response.cookies.set(cookie.name, cookie.value, cookie.options as Parameters<typeof response.cookies.set>[2])
    return response
  } catch (error) {
    console.error('Customer sign-in verification failed:', error)
    return NextResponse.json({ error: 'Sign-in is temporarily unavailable.' }, { status: 503 })
  }
}
