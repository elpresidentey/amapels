import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { checkApiRateLimit } from '@/lib/apiRateLimit'
import { sendCustomerLoginCode } from '@/lib/email'
import {
  deleteLoginChallenge,
  saveLoginChallenge,
} from '@/lib/loginChallenges'

export const dynamic = 'force-dynamic'

const RESEND_COOLDOWN_MS = 60 * 1000

function hashCode(email: string, code: string, secret: string) {
  return crypto.createHmac('sha256', secret).update(`${email}\0${code}`).digest('hex')
}

export async function POST(request: NextRequest) {
  try {
    const rate = await checkApiRateLimit(request, 'customer-login-request', 10, 10 * 60 * 1000)
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many sign-in requests. Please try again shortly.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      )
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
    }

    const input = body as { email?: unknown; name?: unknown }
    const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : ''
    const nameInput = typeof input?.name === 'string' ? input.name.trim().slice(0, 100) : ''
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
    }

    const secret = process.env.JWT_SECRET
    if (!secret) {
      console.error('Customer sign-in is unavailable: JWT_SECRET is not configured')
      return NextResponse.json({ error: 'Sign-in is temporarily unavailable.' }, { status: 503 })
    }

    const code = crypto.randomInt(0, 100_000_000).toString().padStart(8, '0')
    const codeHash = hashCode(email, code, secret)

    let result
    try {
      result = await saveLoginChallenge({
        email,
        name: nameInput || email.split('@')[0],
        codeHash,
        now: new Date(),
        cooldownMs: RESEND_COOLDOWN_MS,
      })
    } catch (error) {
      console.error('Could not store sign-in challenge:', error)
      return NextResponse.json({ error: 'Sign-in is temporarily unavailable.' }, { status: 503 })
    }

    if (result.throttled) {
      return NextResponse.json({ success: true, message: 'If the address can receive mail, a code has been sent.' })
    }

    let emailResult
    try {
      emailResult = await sendCustomerLoginCode(email, code)
    } catch (error) {
      console.error('Customer sign-in email delivery failed:', error)
      emailResult = { sent: false, reason: 'Email provider error' }
    }
    if (!emailResult.sent) {
      await deleteLoginChallenge(email, codeHash).catch((error) => {
        console.error('Could not clear unsent sign-in challenge:', error)
      })
      console.error('Customer sign-in email could not be sent:', emailResult.reason || 'Email provider unavailable')
      return NextResponse.json({ error: 'We could not send a sign-in code right now. Please try again later.' }, { status: 503 })
    }

    return NextResponse.json({ success: true, message: 'If the address can receive mail, a code has been sent.' })
  } catch (error) {
    console.error('Customer sign-in request failed:', error)
    return NextResponse.json({ error: 'Sign-in is temporarily unavailable.' }, { status: 503 })
  }
}
