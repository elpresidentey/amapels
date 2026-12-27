import { createClient } from '@supabase/supabase-js'
import type { DeliveryZone, DeliveryZoneInput } from './delivery'
import { zoneInputToRow } from './delivery'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseKey) {
  console.error('Missing Supabase environment variables:', {
    hasUrl: !!supabaseUrl,
    hasKey: !!supabaseKey
  })
}

// Create client with fallback handling
export const supabase = supabaseUrl && supabaseKey 
  ? createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      },
      // Next.js caches GET fetches by default; Supabase reads must always be
      // fresh so admin edits (blog posts, products, orders) appear immediately.
      global: {
        fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
      },
    })
  : null as any

// Types for our database tables
export interface Product {
  id: string
  name: string
  description: string | null
  price: number
  image: string | null
  images: string[] | null
  category: string | null
  /** Pieces in stock. null = not counted yet; 0 = sold out. */
  stock: number | null
  /** Admin's manual availability switch. Treated as true when missing. */
  available: boolean | null
  featured: boolean
  created_at: string
  updated_at: string
}

// Normalize inventory fields coming from the admin form into DB values.
// Empty/invalid stock -> null (not counted); 0 is a valid value (= sold out).
export function normalizeStock(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n >= 0 ? n : null
}

// Missing/undefined availability defaults to true; only an explicit false marks unavailable.
export function normalizeAvailable(value: unknown): boolean {
  return value !== false
}

// Get all product images, falling back to the single image column.
// Handles: proper arrays, JSON-encoded strings, and legacy text[] rows.
export function getProductImages(product: Product): string[] {
  const raw: unknown = (product as { images?: unknown }).images

  if (Array.isArray(raw) && raw.length > 0) {
    return raw.filter((img): img is string => typeof img === 'string' && img.trim().length > 0)
  }

  if (typeof raw === 'string' && raw.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.filter((img): img is string => typeof img === 'string' && img.trim().length > 0)
      }
    } catch {
      // Not JSON — treat as a single URL
      return [raw]
    }
  }

  if (product.image) {
    return [product.image]
  }
  return []
}

export interface Order {
  id: string
  order_number: string
  customer_name: string
  customer_email: string
  customer_phone: string
  items: OrderItem[]
  shipping_address: ShippingAddress
  payment_reference: string | null
  payment_status: string
  status: string
  subtotal: number
  shipping_cost: number
  tax: number
  total: number
  tracking_number: string | null
  estimated_delivery: string | null
  metadata: Record<string, any> | null
  // Delivery + gifting (added in 20261226090000_delivery_zones_gifting.sql)
  recipient_name?: string | null
  recipient_phone?: string | null
  gift_note?: string | null
  delivery_zone_id?: string | null
  delivery_zone_name?: string | null
  delivery_option?: 'standard' | 'express' | string | null
  delivery_eta_min_days?: number | null
  delivery_eta_max_days?: number | null
  delivery_area?: string | null
  delivery_landmark?: string | null
  discount_total?: number | null
  checkout_token?: string | null
  created_at: string
  updated_at: string
}

export interface OrderItem {
  productId: string
  name: string
  price: number
  quantity: number
  image: string
}

export interface ShippingAddress {
  street: string
  city: string
  state: string
  postalCode: string
  country: string
  /** Locality / area, e.g. "Garki, Wuse II" (city mirrors area for older views). */
  area?: string
  landmark?: string
}

// Helper functions
export async function getProducts(options?: {
  category?: string
  featured?: boolean
  limit?: number
}) {
  if (!supabase) {
    throw new Error('Supabase client not initialized')
  }

  let query = supabase.from('products').select('*')

  if (options?.category) {
    query = query.eq('category', options.category)
  }

  if (options?.featured !== undefined) {
    query = query.eq('featured', options.featured)
  }

  if (options?.limit) {
    query = query.limit(options.limit)
  }

  const { data, error } = await query.order('created_at', { ascending: false })

  if (error) throw error
  return data as Product[]
}

export async function getProduct(id: string) {
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .eq('id', id)
    .single()

  if (error) throw error
  return data as Product
}

export async function createOrder(orderData: Omit<Order, 'id' | 'created_at' | 'updated_at' | 'order_number'>) {
  if (!supabase) {
    throw new Error('Supabase client not initialized')
  }

  // Generate unique order number with retry logic for uniqueness
  let orderNumber: string
  let attempts = 0
  const maxAttempts = 5
  
  while (attempts < maxAttempts) {
    orderNumber = `AMP${new Date().getFullYear()}${String(Math.floor(Math.random() * 100000)).padStart(5, '0')}`
    
    try {
      const { data, error } = await supabase
        .from('orders')
        .insert([{ ...orderData, order_number: orderNumber }])
        .select()
        .single()

      if (error) {
        // If it's a unique constraint violation, try with a different number
        if (error.code === '23505' && error.message.includes('order_number')) {
          attempts++
          console.log(`Order number conflict, retrying (attempt ${attempts}/${maxAttempts})`)
          continue
        }
        throw error
      }
      
      return data as Order
    } catch (error: any) {
      // If it's not a unique constraint error, throw immediately
      if (error.code !== '23505') {
        throw error
      }
      attempts++
      if (attempts >= maxAttempts) {
        throw new Error('Failed to generate unique order number after multiple attempts')
      }
    }
  }
  
  throw new Error('Failed to create order')
}

export async function getOrders(options?: {
  status?: string
  paymentStatus?: string
  search?: string
  limit?: number
  offset?: number
}) {
  let query = supabase.from('orders').select('*', { count: 'exact' })

  // Free-text search across the fields admins look up by phone/drawer. Strip
  // PostgREST filter syntax characters so the term cannot alter the query.
  const search = (options?.search || '')
    .replace(/[^\p{L}\p{N}@.+\-\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  if (search) {
    const pattern = `%${search}%`
    query = query.or(
      [
        `order_number.ilike.${pattern}`,
        `customer_name.ilike.${pattern}`,
        `customer_email.ilike.${pattern}`,
        `customer_phone.ilike.${pattern}`,
        `tracking_number.ilike.${pattern}`,
        `payment_reference.ilike.${pattern}`,
      ].join(',')
    )
  }

  if (options?.status && options.status !== 'all') {
    // 'packed' covers rows written before the processing -> packed rename.
    if (options.status === 'packed') {
      query = query.in('status', ['packed', 'processing'])
    } else {
      query = query.eq('status', options.status)
    }
  }

  if (options?.paymentStatus && options.paymentStatus !== 'all') {
    query = query.eq('payment_status', options.paymentStatus)
  }

  if (options?.limit) {
    query = query.limit(options.limit)
  }

  if (options?.offset) {
    query = query.range(options.offset, options.offset + (options.limit || 50) - 1)
  }

  const { data, error, count } = await query.order('created_at', { ascending: false })

  if (error) throw error
  return { orders: data as Order[], total: count || 0 }
}

export async function getOrder(id: string) {
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('id', id)
    .single()

  if (error) throw error
  return data as Order
}

export async function updateOrderStatus(
  id: string,
  status: string,
  extras?: {
    trackingNumber?: string | null
    estimatedDelivery?: string | null
    metadata?: Record<string, any> | null
  }
) {
  const updateData: Record<string, any> = { status, updated_at: new Date().toISOString() }
  if (extras?.trackingNumber !== undefined) updateData.tracking_number = extras.trackingNumber
  if (extras?.estimatedDelivery !== undefined) updateData.estimated_delivery = extras.estimatedDelivery
  if (extras?.metadata !== undefined) updateData.metadata = extras.metadata

  const { data, error } = await supabase
    .from('orders')
    .update(updateData)
    .eq('id', id)
    .select()
    .single()

  if (error) throw error
  return data as Order
}

export async function getOrderByReference(reference: string) {
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('payment_reference', reference)
    .maybeSingle()

  if (error) throw error
  return (data as Order | null) || null
}

export async function getOrderByCheckoutId(checkoutId: string) {
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('metadata->>bachs_checkout_id', checkoutId)
    .limit(1)
    .maybeSingle()

  if (error) throw error
  return (data as Order | null) || null
}

/** Update only the payment-side fields of an order. */
export async function updateOrderPayment(
  id: string,
  patch: {
    payment_status?: string
    status?: string
    payment_reference?: string | null
    metadata?: Record<string, any> | null
  }
) {
  const { data, error } = await supabase
    .from('orders')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw error
  return (data as Order | null) || null
}

/**
 * Atomically move an unpaid order to paid.
 * Returns null when another request (webhook or browser verification) already
 * did it, which is what keeps fulfilment and the confirmation email single-shot.
 */
export async function markOrderPaid(
  id: string,
  patch: { payment_reference?: string | null; metadata?: Record<string, any> | null } = {}
) {
  const { data, error } = await supabase
    .from('orders')
    .update({
      payment_status: 'paid',
      ...(patch.payment_reference !== undefined
        ? { payment_reference: patch.payment_reference }
        : {}),
      ...(patch.metadata !== undefined ? { metadata: patch.metadata } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .neq('payment_status', 'paid')
    .select()
    .maybeSingle()

  if (error) throw error
  return (data as Order | null) || null
}

export async function markOrderPaymentFailed(id: string, metadata?: Record<string, any> | null) {
  const { data, error } = await supabase
    .from('orders')
    .update({
      payment_status: 'failed',
      ...(metadata !== undefined ? { metadata } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('payment_status', 'pending')
    .select()
    .maybeSingle()

  if (error) throw error
  return (data as Order | null) || null
}

// ---------------------------------------------------------------------------
// Delivery zones
// ---------------------------------------------------------------------------

export async function getDeliveryZones(options?: { activeOnly?: boolean }): Promise<DeliveryZone[]> {
  if (!supabase) throw new Error('Supabase client not initialized')

  let query = supabase.from('delivery_zones').select('*')
  if (options?.activeOnly) {
    query = query.eq('is_active', true)
  }

  const { data, error } = await query
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) throw error
  return (data || []) as DeliveryZone[]
}

export async function getDeliveryZone(id: string): Promise<DeliveryZone | null> {
  if (!supabase) throw new Error('Supabase client not initialized')

  const { data, error } = await supabase
    .from('delivery_zones')
    .select('*')
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  return (data as DeliveryZone | null) || null
}

export async function createDeliveryZone(input: DeliveryZoneInput): Promise<DeliveryZone> {
  if (!supabase) throw new Error('Supabase client not initialized')

  const { data, error } = await supabase
    .from('delivery_zones')
    .insert([zoneInputToRow(input)])
    .select()
    .single()

  if (error) throw error
  return data as DeliveryZone
}

export async function updateDeliveryZone(
  id: string,
  input: DeliveryZoneInput
): Promise<DeliveryZone | null> {
  if (!supabase) throw new Error('Supabase client not initialized')

  const { data, error } = await supabase
    .from('delivery_zones')
    .update({ ...zoneInputToRow(input), updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw error
  return (data as DeliveryZone | null) || null
}

export async function deleteDeliveryZone(id: string): Promise<boolean> {
  if (!supabase) throw new Error('Supabase client not initialized')

  const { data, error } = await supabase
    .from('delivery_zones')
    .delete()
    .eq('id', id)
    .select('id')
    .maybeSingle()

  if (error) throw error
  return Boolean(data)
}

// ---------------------------------------------------------------------------
// Checkout attempt cleanup
// ---------------------------------------------------------------------------

/**
 * A new checkout attempt with the same browser token supersedes older pending
 * orders, so a customer who edits their address can never end up with two
 * live payment sessions counted as current orders.
 */
export async function abandonPendingOrdersForToken(token: string): Promise<number> {
  if (!supabase || !token) return 0

  const { data, error } = await supabase
    .from('orders')
    .update({ payment_status: 'abandoned', updated_at: new Date().toISOString() })
    .eq('checkout_token', token)
    .eq('payment_status', 'pending')
    .select('id')

  if (error) throw error
  return (data || []).length
}

/**
 * Sweep stale pending orders: anything older than 24 hours, or whose Bachs
 * session expiry has passed, is marked abandoned. Paid orders are never touched.
 */
export async function sweepAbandonedOrders(): Promise<number> {
  if (!supabase) return 0

  const nowIso = new Date().toISOString()
  const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  let swept = 0

  const staleByAge = await supabase
    .from('orders')
    .update({ payment_status: 'abandoned', updated_at: nowIso })
    .eq('payment_status', 'pending')
    .lt('created_at', cutoffIso)
    .select('id')
  if (staleByAge.error) throw staleByAge.error
  swept += (staleByAge.data || []).length

  const staleByExpiry = await supabase
    .from('orders')
    .update({ payment_status: 'abandoned', updated_at: nowIso })
    .eq('payment_status', 'pending')
    .lt('metadata->>bachs_expires_at', nowIso)
    .select('id')
  if (staleByExpiry.error) throw staleByExpiry.error
  swept += (staleByExpiry.data || []).length

  return swept
}

// ---------------------------------------------------------------------------
// Payment events (webhook dedupe + audit trail)
// ---------------------------------------------------------------------------

export interface PaymentEventRecord {
  id: string
  provider: string
  event_id: string | null
  event_type: string
  order_id: string | null
  amount: number | null
  currency: string | null
  payload: Record<string, any>
  outcome: string | null
  last_error: string | null
  received_at: string
  processed_at: string | null
}

/**
 * Record that a verified webhook event arrived.
 *
 * `id` is the stable dedupe key: Bachs' event id when present, otherwise a
 * hash built by the caller. Returns `alreadyProcessed: true` when the event
 * was fully handled before, so the caller can answer 200 without side effects.
 * Rows whose earlier attempt failed (processed_at = null) are returned for retry.
 */
export async function claimPaymentEvent(input: {
  id: string
  provider?: string
  eventId?: string | null
  eventType: string
  orderId?: string | null
  amount?: number | null
  currency?: string | null
  payload: Record<string, any>
}): Promise<{ event: PaymentEventRecord; alreadyProcessed: boolean }> {
  if (!supabase) throw new Error('Supabase client not initialized')

  const row = {
    id: input.id,
    provider: input.provider || 'bachs',
    event_id: input.eventId ?? null,
    event_type: input.eventType,
    order_id: input.orderId ?? null,
    amount: Number.isFinite(Number(input.amount)) ? Number(input.amount) : null,
    currency: input.currency ?? null,
    payload: input.payload || {},
  }

  const inserted = await supabase.from('payment_events').insert([row]).select().single()
  if (!inserted.error && inserted.data) {
    return { event: inserted.data as PaymentEventRecord, alreadyProcessed: false }
  }

  if (inserted.error && inserted.error.code !== '23505') {
    throw inserted.error
  }

  const existing = await supabase
    .from('payment_events')
    .select('*')
    .eq('id', input.id)
    .single()
  if (existing.error) throw existing.error

  const event = existing.data as PaymentEventRecord
  return { event, alreadyProcessed: Boolean(event.processed_at) }
}

export async function finishPaymentEvent(
  id: string,
  patch: {
    outcome: string
    orderId?: string | null
    processed?: boolean
    lastError?: string | null
  }
): Promise<void> {
  if (!supabase) return

  const update: Record<string, any> = {
    outcome: patch.outcome,
    last_error: patch.lastError ?? null,
  }
  if (patch.orderId !== undefined) update.order_id = patch.orderId
  if (patch.processed !== false) update.processed_at = new Date().toISOString()

  const { error } = await supabase.from('payment_events').update(update).eq('id', id)
  if (error) throw error
}

export async function getPaymentEventsForOrder(orderId: string): Promise<PaymentEventRecord[]> {
  if (!supabase) return []

  const { data, error } = await supabase
    .from('payment_events')
    .select('*')
    .eq('order_id', orderId)
    .order('received_at', { ascending: false })
    .limit(50)

  if (error) throw error
  return (data || []) as PaymentEventRecord[]
}
