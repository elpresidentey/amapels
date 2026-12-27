// Server-side delivery rate provider.
//
// The default provider reads the editable `delivery_zones` table. Checkout
// code depends only on `DeliveryRateProvider` (see `src/lib/delivery.ts`), so
// a courier rates API can be plugged in later by implementing the interface
// and calling `setDeliveryRateProvider()` — no checkout code changes.

import {
  buildDeliveryQuote,
  normalizeState,
  type DeliveryQuote,
  type DeliveryRateProvider,
} from './delivery'
import { getDeliveryZones } from './supabase'

export class NoDeliveryZoneError extends Error {
  readonly code = 'NO_DELIVERY_ZONE'
  readonly state: string

  constructor(state: string) {
    const label = normalizeState(state) || state
    super(`We do not deliver to ${label} yet. Please choose another state or contact us.`)
    this.name = 'NoDeliveryZoneError'
    this.state = label
  }
}

/** Zone-table provider: the source of truth is Admin → Delivery. */
export const zoneTableRateProvider: DeliveryRateProvider = {
  name: 'zone-table',
  async getQuote(state: string): Promise<DeliveryQuote | null> {
    const zones = await getDeliveryZones({ activeOnly: true })
    return buildDeliveryQuote(zones, state)
  },
}

let activeProvider: DeliveryRateProvider = zoneTableRateProvider

export function getDeliveryRateProvider(): DeliveryRateProvider {
  return activeProvider
}

/** Register a different fee source (e.g. a courier API adapter). */
export function setDeliveryRateProvider(provider: DeliveryRateProvider): void {
  activeProvider = provider
}

/**
 * Fetch the delivery quote for a state or throw NoDeliveryZoneError.
 * Used by checkout so an uncovered state can never be paid for.
 */
export async function requireDeliveryQuote(state: string): Promise<DeliveryQuote> {
  const quote = await activeProvider.getQuote(state)
  if (!quote) throw new NoDeliveryZoneError(state)
  return quote
}
