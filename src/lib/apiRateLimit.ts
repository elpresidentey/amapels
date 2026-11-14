import type { NextRequest } from 'next/server'

// In-memory fixed-window rate limiter.
//
// Previously this used MongoDB + JWT_SECRET, which made order tracking and
// customer sign-in fail hard (503) whenever either wasn't configured. Rate
// limiting is a protective nicety, not a critical path — so it now lives in
// process memory (same approach as the newsletter route) and can never throw.
//
// Note: on serverless platforms each instance keeps its own buckets, so the
// effective limit is per-instance. That's an acceptable trade for the
// low-traffic endpoints protected here.
const buckets = new Map<string, { count: number; resetAt: number }>()

export async function checkApiRateLimit(
  request: NextRequest,
  scope: string,
  maxRequests: number,
  windowMs: number
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const ip =
    request.headers.get('x-real-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  const now = Date.now()
  const window = Math.floor(now / windowMs)
  const key = `${scope}:${ip}:${window}`

  const existing = buckets.get(key)
  const count = existing && existing.resetAt > now ? existing.count + 1 : 1
  buckets.set(key, { count, resetAt: (window + 1) * windowMs })

  // Opportunistic cleanup so the map can't grow unbounded
  if (buckets.size > 10_000) {
    for (const [k, v] of buckets) {
      if (v.resetAt <= now) buckets.delete(k)
    }
  }

  return {
    allowed: count <= maxRequests,
    retryAfterSeconds: Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1000)),
  }
}
