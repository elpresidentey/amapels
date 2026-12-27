// Customer one-time email sign-in challenges stored in Supabase.
//
// Replaces the old MongoDB CustomerLoginChallenge model. Rows are short-lived
// (10 minutes), single-use, and deleted on successful verification.

import { supabase } from './supabase'

export const LOGIN_CODE_TTL_MS = 10 * 60 * 1000
export const LOGIN_RESEND_COOLDOWN_MS = 60 * 1000
export const MAX_LOGIN_ATTEMPTS = 5

export interface LoginChallengeRow {
  email: string
  name: string
  code_hash: string
  attempts: number
  last_sent_at: string
  expires_at: string
}

/** Best-effort cleanup of expired challenges; never blocks sign-in. */
export async function cleanupExpiredLoginChallenges(): Promise<void> {
  try {
    await supabase
      .from('customer_login_challenges')
      .delete()
      .lt('expires_at', new Date().toISOString())
  } catch {
    // Cleanup is opportunistic; verification still checks expires_at.
  }
}

/**
 * Create or replace a challenge unless one was sent within the cooldown.
 * Returns throttled=true when a recent code is still in effect.
 */
export async function saveLoginChallenge(input: {
  email: string
  name: string
  codeHash: string
  now: Date
  cooldownMs?: number
}): Promise<{ throttled: boolean }> {
  const cooldownMs = input.cooldownMs ?? LOGIN_RESEND_COOLDOWN_MS
  await cleanupExpiredLoginChallenges()

  const { data: existing, error: existingError } = await supabase
    .from('customer_login_challenges')
    .select('last_sent_at')
    .eq('email', input.email)
    .maybeSingle()
  if (existingError) throw existingError

  if (existing?.last_sent_at) {
    const lastSent = new Date(existing.last_sent_at).getTime()
    if (Number.isFinite(lastSent) && lastSent > input.now.getTime() - cooldownMs) {
      return { throttled: true }
    }
  }

  const { error } = await supabase.from('customer_login_challenges').upsert(
    {
      email: input.email,
      name: input.name,
      code_hash: input.codeHash,
      attempts: 0,
      last_sent_at: input.now.toISOString(),
      expires_at: new Date(input.now.getTime() + LOGIN_CODE_TTL_MS).toISOString(),
    },
    { onConflict: 'email' }
  )
  if (error) throw error
  return { throttled: false }
}

/** Undo a challenge when the sign-in email could not be delivered. */
export async function deleteLoginChallenge(email: string, codeHash: string): Promise<void> {
  await supabase
    .from('customer_login_challenges')
    .delete()
    .eq('email', email)
    .eq('code_hash', codeHash)
}

export async function getActiveLoginChallenge(email: string): Promise<LoginChallengeRow | null> {
  const { data, error } = await supabase
    .from('customer_login_challenges')
    .select('email, name, code_hash, attempts, last_sent_at, expires_at')
    .eq('email', email)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()
  if (error) throw error
  return (data as LoginChallengeRow | null) || null
}

/** Increment attempts after a wrong code, capped at MAX_LOGIN_ATTEMPTS. */
export async function incrementLoginAttempts(
  email: string,
  codeHash: string,
  currentAttempts: number
): Promise<void> {
  const nextAttempts = Math.min(currentAttempts + 1, MAX_LOGIN_ATTEMPTS)
  await supabase
    .from('customer_login_challenges')
    .update({ attempts: nextAttempts })
    .eq('email', email)
    .eq('code_hash', codeHash)
    .lt('attempts', MAX_LOGIN_ATTEMPTS)
}

/**
 * Atomically consume a challenge for a correct code. Deleting with a matching
 * filter makes the code single-use, including under concurrent requests.
 */
export async function consumeLoginChallenge(
  email: string,
  codeHash: string
): Promise<{ email: string; name: string } | null> {
  const { data, error } = await supabase
    .from('customer_login_challenges')
    .delete()
    .eq('email', email)
    .eq('code_hash', codeHash)
    .lt('attempts', MAX_LOGIN_ATTEMPTS)
    .gt('expires_at', new Date().toISOString())
    .select('email, name')
    .maybeSingle()
  if (error) throw error
  return (data as { email: string; name: string } | null) || null
}
