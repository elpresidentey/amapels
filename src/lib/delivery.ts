// Delivery fee logic — the single module for zone matching, fees, ETAs and
// zone validation.
//
// This file is isomorphic (no server imports) so the checkout page and the
// server routes share the same state names, labels and ETA formatting. The
// database/courier binding lives in `src/lib/deliveryRates.ts`, which
// implements `DeliveryRateProvider`. To plug in a courier rates API later,
// implement that interface and register it there — checkout code does not
// change.

import { roundMoney } from './pricing'

/** All 36 Nigerian states + FCT. Canonical labels stored in delivery_zones.states. */
export const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
  'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT - Abuja', 'Gombe',
  'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos',
  'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto',
  'Taraba', 'Yobe', 'Zamfara',
] as const

export type NigerianState = (typeof NIGERIAN_STATES)[number]

export type DeliveryOptionCode = 'standard' | 'express'

export const DELIVERY_OPTION_CODES: readonly DeliveryOptionCode[] = ['standard', 'express'] as const

export const DELIVERY_OPTION_LABELS: Record<DeliveryOptionCode, string> = {
  standard: 'Standard Delivery',
  express: 'Express Delivery',
}

export const GIFT_NOTE_MAX_LENGTH = 300

export const MAX_DELIVERY_FEE = 10_000_000
export const MAX_ETA_DAYS = 90

/** Row shape of the `delivery_zones` table. */
export interface DeliveryZone {
  id: string
  name: string
  states: string[]
  standard_fee: number
  express_fee: number
  standard_min_days: number
  standard_max_days: number
  express_min_days: number
  express_max_days: number
  express_enabled: boolean
  is_active: boolean
  sort_order: number
  created_at?: string
  updated_at?: string
}

/** Camel-case shape returned by the admin API and used by the admin form. */
export interface SerializedDeliveryZone {
  id: string
  name: string
  states: string[]
  standardFee: number
  expressFee: number
  standardMinDays: number
  standardMaxDays: number
  expressMinDays: number
  expressMaxDays: number
  expressEnabled: boolean
  isActive: boolean
  sortOrder: number
  createdAt: string | null
  updatedAt: string | null
}

export interface DeliveryZoneInput {
  name: string
  states: string[]
  standardFee: number
  expressFee: number
  standardMinDays: number
  standardMaxDays: number
  expressMinDays: number
  expressMaxDays: number
  expressEnabled: boolean
  isActive: boolean
  sortOrder: number
}

export interface DeliveryOptionQuote {
  code: DeliveryOptionCode
  label: string
  fee: number
  etaMinDays: number
  etaMaxDays: number
  etaLabel: string
}

export interface DeliveryQuote {
  state: string
  zone: { id: string; name: string }
  options: DeliveryOptionQuote[]
}

/** Contract for fee sources. The DB zone table is the default; a courier API can replace it. */
export interface DeliveryRateProvider {
  name: string
  getQuote(state: string): Promise<DeliveryQuote | null>
}

// ---------------------------------------------------------------------------
// State normalisation
// ---------------------------------------------------------------------------

const STATE_LOOKUP = new Map<string, string>()

function lookupKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[._\-/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

for (const state of NIGERIAN_STATES) {
  STATE_LOOKUP.set(lookupKey(state), state)
}

const STATE_ALIASES: Record<string, string> = {
  abuja: 'FCT - Abuja',
  fct: 'FCT - Abuja',
  'fct abuja': 'FCT - Abuja',
  'abuja fct': 'FCT - Abuja',
  'federal capital territory': 'FCT - Abuja',
  'federal capital territory abuja': 'FCT - Abuja',
  'fct abuja nigeria': 'FCT - Abuja',
  nassarawa: 'Nasarawa',
  akwaibom: 'Akwa Ibom',
  crossriver: 'Cross River',
  'akwa ibom state': 'Akwa Ibom',
  'cross river state': 'Cross River',
  'lagos state': 'Lagos',
  'abuja (fct)': 'FCT - Abuja',
}

for (const [alias, canonical] of Object.entries(STATE_ALIASES)) {
  STATE_LOOKUP.set(lookupKey(alias), canonical)
}

/**
 * Map free-form input to a canonical Nigerian state name, or null when the
 * value is not a recognised state. Handles aliases like "Abuja", "FCT" and
 * "FCT - Abuja".
 */
export function normalizeState(input: unknown): NigerianState | null {
  if (typeof input !== 'string') return null
  const key = lookupKey(input)
  if (!key) return null
  return (STATE_LOOKUP.get(key) as NigerianState | undefined) || null
}

export function isNigerianState(input: unknown): input is NigerianState {
  return normalizeState(input) !== null
}

// ---------------------------------------------------------------------------
// ETA formatting
// ---------------------------------------------------------------------------

function formatDays(count: number): string {
  return `${count} ${count === 1 ? 'day' : 'days'}`
}

/** "Same day", "Same day – 1 day", "2–4 days", "5 days". */
export function formatEtaLabel(minDaysRaw: unknown, maxDaysRaw: unknown): string {
  const parsedMin = Math.floor(Number(minDaysRaw))
  const parsedMax = Math.floor(Number(maxDaysRaw))
  const min = Number.isFinite(parsedMin) && parsedMin > 0 ? parsedMin : 0
  const max = Number.isFinite(parsedMax) && parsedMax > min ? parsedMax : min

  if (max === 0) return 'Same day'
  if (min === 0) return `Same day – ${formatDays(max)}`
  if (min === max) return formatDays(min)
  return `${min}–${max} days`
}

// ---------------------------------------------------------------------------
// Quote building
// ---------------------------------------------------------------------------

function toFee(value: unknown): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return 0
  return roundMoney(parsed)
}

function toDays(value: unknown): number {
  const parsed = Math.floor(Number(value))
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
}

export function buildZoneOptions(zone: DeliveryZone): DeliveryOptionQuote[] {
  const options: DeliveryOptionQuote[] = [
    {
      code: 'standard',
      label: DELIVERY_OPTION_LABELS.standard,
      fee: toFee(zone.standard_fee),
      etaMinDays: toDays(zone.standard_min_days),
      etaMaxDays: toDays(zone.standard_max_days),
      etaLabel: formatEtaLabel(zone.standard_min_days, zone.standard_max_days),
    },
  ]

  if (zone.express_enabled) {
    options.push({
      code: 'express',
      label: DELIVERY_OPTION_LABELS.express,
      fee: toFee(zone.express_fee),
      etaMinDays: toDays(zone.express_min_days),
      etaMaxDays: toDays(zone.express_max_days),
      etaLabel: formatEtaLabel(zone.express_min_days, zone.express_max_days),
    })
  }

  return options
}

export function zoneCoversState(zone: Pick<DeliveryZone, 'states'>, state: string): boolean {
  const canonical = normalizeState(state)
  if (!canonical) return false
  return (zone.states || []).some((candidate) => normalizeState(candidate) === canonical)
}

function bySortOrder(a: DeliveryZone, b: DeliveryZone): number {
  const orderDelta = toDays(a.sort_order) - toDays(b.sort_order)
  if (orderDelta !== 0) return orderDelta
  return String(a.id).localeCompare(String(b.id))
}

/** Resolve the active zone that serves a state (lowest sort order wins if data overlaps). */
export function findZoneForState(zones: DeliveryZone[], state: string): DeliveryZone | null {
  const canonical = normalizeState(state)
  if (!canonical) return null
  const matches = zones
    .filter((zone) => zone.is_active && zoneCoversState(zone, canonical))
    .sort(bySortOrder)
  return matches[0] || null
}

/**
 * Build the delivery quote for a state from a list of zones.
 * Returns null when no active zone covers the state.
 */
export function buildDeliveryQuote(zones: DeliveryZone[], state: string): DeliveryQuote | null {
  const canonical = normalizeState(state)
  if (!canonical) return null
  const zone = findZoneForState(zones, canonical)
  if (!zone) return null
  const options = buildZoneOptions(zone)
  if (options.length === 0) return null
  return {
    state: canonical,
    zone: { id: zone.id, name: zone.name },
    options,
  }
}

export function findDeliveryOption(
  quote: DeliveryQuote | null | undefined,
  code: unknown
): DeliveryOptionQuote | null {
  if (!quote || (code !== 'standard' && code !== 'express')) return null
  return quote.options.find((option) => option.code === code) || null
}

export function normalizeDeliveryOption(value: unknown): DeliveryOptionCode | null {
  return value === 'standard' || value === 'express' ? value : null
}

export function deliveryOptionLabel(code: string | null | undefined): string | null {
  if (code === 'standard' || code === 'express') return DELIVERY_OPTION_LABELS[code]
  return null
}

/** Human ETA label from an order snapshot (null when unknown). */
export function orderEtaLabel(
  minDays: number | null | undefined,
  maxDays: number | null | undefined
): string | null {
  if (minDays === null || minDays === undefined || maxDays === null || maxDays === undefined) {
    return null
  }
  if (!Number.isFinite(Number(minDays)) || !Number.isFinite(Number(maxDays))) return null
  return formatEtaLabel(minDays, maxDays)
}

// ---------------------------------------------------------------------------
// Admin CRUD: serialisation + validation
// ---------------------------------------------------------------------------

export function serializeDeliveryZone(zone: DeliveryZone): SerializedDeliveryZone {
  return {
    id: zone.id,
    name: zone.name,
    states: Array.isArray(zone.states) ? zone.states : [],
    standardFee: Number(zone.standard_fee) || 0,
    expressFee: Number(zone.express_fee) || 0,
    standardMinDays: Number(zone.standard_min_days) || 0,
    standardMaxDays: Number(zone.standard_max_days) || 0,
    expressMinDays: Number(zone.express_min_days) || 0,
    expressMaxDays: Number(zone.express_max_days) || 0,
    expressEnabled: zone.express_enabled !== false,
    isActive: zone.is_active !== false,
    sortOrder: Number(zone.sort_order) || 0,
    createdAt: zone.created_at || null,
    updatedAt: zone.updated_at || null,
  }
}

/** Serialized zone -> DB row (without id/timestamps). */
export function zoneInputToRow(input: DeliveryZoneInput) {
  return {
    name: input.name,
    states: input.states,
    standard_fee: input.standardFee,
    express_fee: input.expressFee,
    standard_min_days: input.standardMinDays,
    standard_max_days: input.standardMaxDays,
    express_min_days: input.expressMinDays,
    express_max_days: input.expressMaxDays,
    express_enabled: input.expressEnabled,
    is_active: input.isActive,
    sort_order: input.sortOrder,
  }
}

/** DB row -> zone input (for merging a partial PATCH over the existing zone). */
export function rowToZoneInput(zone: DeliveryZone): DeliveryZoneInput {
  const serialized = serializeDeliveryZone(zone)
  return {
    name: serialized.name,
    states: serialized.states,
    standardFee: serialized.standardFee,
    expressFee: serialized.expressFee,
    standardMinDays: serialized.standardMinDays,
    standardMaxDays: serialized.standardMaxDays,
    expressMinDays: serialized.expressMinDays,
    expressMaxDays: serialized.expressMaxDays,
    expressEnabled: serialized.expressEnabled,
    isActive: serialized.isActive,
    sortOrder: serialized.sortOrder,
  }
}

export function defaultZoneInput(): DeliveryZoneInput {
  return {
    name: '',
    states: [],
    standardFee: 3000,
    expressFee: 5000,
    standardMinDays: 1,
    standardMaxDays: 2,
    expressMinDays: 0,
    expressMaxDays: 1,
    expressEnabled: true,
    isActive: true,
    sortOrder: 10,
  }
}

/** Parse a number coming from an admin form or JSON (accepts "3,000" and "₦3,000"). */
function parseNumber(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const cleaned = value.replace(/[₦,\s]/g, '')
    if (!cleaned) return NaN
    return Number(cleaned)
  }
  return NaN
}

export type ZoneParseResult =
  | { ok: true; value: DeliveryZoneInput }
  | { ok: false; errors: string[] }

/**
 * Validate and normalise a full zone payload. `base` supplies fallbacks for
 * missing fields (used for partial PATCH updates).
 */
export function parseDeliveryZoneInput(raw: unknown, base?: DeliveryZoneInput): ZoneParseResult {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const fallback = base || defaultZoneInput()
  const errors: string[] = []

  const pick = <T>(key: string, fallbackValue: T): unknown =>
    source[key] !== undefined ? source[key] : fallbackValue

  const rawName = pick('name', fallback.name)
  const name = typeof rawName === 'string' ? rawName.trim() : ''
  if (name.length < 2) errors.push('Zone name is required (at least 2 characters)')
  if (name.length > 80) errors.push('Zone name must be 80 characters or fewer')

  const rawStates = pick('states', fallback.states)
  if (!Array.isArray(rawStates)) {
    errors.push('States must be a list')
  }
  const states: string[] = []
  if (Array.isArray(rawStates)) {
    for (const candidate of rawStates) {
      const canonical = normalizeState(candidate)
      if (!canonical) {
        errors.push(`Unknown state: ${String(candidate)}`)
        continue
      }
      if (!states.includes(canonical)) states.push(canonical)
    }
    if (states.length === 0 && errors.length === 0) {
      errors.push('Assign at least one state to this zone')
    }
  }

  const fee = (key: keyof DeliveryZoneInput, label: string): number => {
    const parsed = parseNumber(pick(key, fallback[key]))
    if (!Number.isFinite(parsed)) {
      errors.push(`${label} must be a number`)
      return 0
    }
    if (parsed < 0) {
      errors.push(`${label} cannot be negative`)
      return 0
    }
    if (parsed > MAX_DELIVERY_FEE) {
      errors.push(`${label} looks too high (max ₦${MAX_DELIVERY_FEE.toLocaleString('en-NG')})`)
      return 0
    }
    return roundMoney(parsed)
  }

  const days = (key: keyof DeliveryZoneInput, label: string): number => {
    const parsed = parseNumber(pick(key, fallback[key]))
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
      errors.push(`${label} must be a whole number of days`)
      return 0
    }
    if (parsed < 0) {
      errors.push(`${label} cannot be negative`)
      return 0
    }
    if (parsed > MAX_ETA_DAYS) {
      errors.push(`${label} must be ${MAX_ETA_DAYS} days or fewer`)
      return 0
    }
    return parsed
  }

  const standardFee = fee('standardFee', 'Standard fee')
  const expressFee = fee('expressFee', 'Express fee')
  const standardMinDays = days('standardMinDays', 'Standard minimum days')
  const standardMaxDays = days('standardMaxDays', 'Standard maximum days')
  const expressMinDays = days('expressMinDays', 'Express minimum days')
  const expressMaxDays = days('expressMaxDays', 'Express maximum days')

  if (standardMinDays > standardMaxDays) {
    errors.push('Standard maximum days must be greater than or equal to the minimum')
  }
  if (expressMinDays > expressMaxDays) {
    errors.push('Express maximum days must be greater than or equal to the minimum')
  }

  const bool = (key: keyof DeliveryZoneInput, fallbackValue: boolean): boolean => {
    const value = pick(key, fallbackValue)
    if (typeof value === 'boolean') return value
    if (value === 'true') return true
    if (value === 'false') return false
    errors.push(`${String(key)} must be true or false`)
    return fallbackValue
  }

  const expressEnabled = bool('expressEnabled', fallback.expressEnabled)
  const isActive = bool('isActive', fallback.isActive)

  const rawSort = pick('sortOrder', fallback.sortOrder)
  const sortParsed = parseNumber(rawSort)
  let sortOrder = fallback.sortOrder
  if (Number.isFinite(sortParsed) && Number.isInteger(sortParsed) && sortParsed >= 0 && sortParsed <= 9999) {
    sortOrder = sortParsed
  } else {
    errors.push('Sort order must be a whole number between 0 and 9999')
  }

  if (errors.length > 0) return { ok: false, errors }

  return {
    ok: true,
    value: {
      name,
      states,
      standardFee,
      expressFee,
      standardMinDays,
      standardMaxDays,
      expressMinDays,
      expressMaxDays,
      expressEnabled,
      isActive,
      sortOrder,
    },
  }
}

export interface StateConflict {
  state: string
  zoneId: string
  zoneName: string
}

/**
 * Active zones must not share a state. Returns conflicts between the proposed
 * zone (active) and other active zones.
 */
export function findActiveStateConflicts(
  zones: DeliveryZone[],
  proposed: { id?: string | null; states: string[]; isActive: boolean }
): StateConflict[] {
  if (!proposed.isActive) return []
  const proposedStates = new Set(
    proposed.states.map((state) => normalizeState(state)).filter(Boolean) as string[]
  )
  const conflicts: StateConflict[] = []
  for (const zone of zones) {
    if (!zone.is_active) continue
    if (proposed.id && zone.id === proposed.id) continue
    for (const state of zone.states || []) {
      const canonical = normalizeState(state)
      if (canonical && proposedStates.has(canonical)) {
        conflicts.push({ state: canonical, zoneId: zone.id, zoneName: zone.name })
      }
    }
  }
  return conflicts
}

/** States not covered by any active zone (checkout will block these). */
export function uncoveredStates(zones: DeliveryZone[]): NigerianState[] {
  const covered = new Set<string>()
  for (const zone of zones) {
    if (!zone.is_active) continue
    for (const state of zone.states || []) {
      const canonical = normalizeState(state)
      if (canonical) covered.add(canonical)
    }
  }
  return NIGERIAN_STATES.filter((state) => !covered.has(state))
}
