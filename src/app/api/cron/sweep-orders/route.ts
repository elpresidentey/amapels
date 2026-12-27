import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { requireAdmin } from '@/lib/admin-guard'
import { sweepAbandonedOrders } from '@/lib/supabase'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function safeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  try {
    return timingSafeEqual(a, b)
  } catch {
    return false
  }
}

/** Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. */
function isCronAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return false
  const header = request.headers.get('authorization') || ''
  const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  const provided = bearer || (request.headers.get('x-cron-secret') || '').trim()
  return Boolean(provided) && safeMatch(provided, secret)
}

async function runSweep(request: NextRequest) {
  if (!isCronAuthorized(request)) {
    const authError = requireAdmin(request)
    if (authError) return authError
  }

  try {
    const swept = await sweepAbandonedOrders()
    return NextResponse.json({ success: true, swept })
  } catch (error) {
    console.error('Abandoned order sweep failed:', error)
    return NextResponse.json({ error: 'Could not sweep stale orders' }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  return runSweep(request)
}

export async function POST(request: NextRequest) {
  return runSweep(request)
}
