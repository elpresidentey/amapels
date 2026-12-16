import { createClient } from '@supabase/supabase-js'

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
      }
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
  limit?: number
  offset?: number
}) {
  let query = supabase.from('orders').select('*', { count: 'exact' })

  if (options?.status && options.status !== 'all') {
    query = query.eq('status', options.status)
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

export async function updateOrderStatus(id: string, status: string, extras?: { trackingNumber?: string; estimatedDelivery?: string }) {
  const updateData: Record<string, any> = { status }
  if (extras?.trackingNumber !== undefined) updateData.tracking_number = extras.trackingNumber
  if (extras?.estimatedDelivery !== undefined) updateData.estimated_delivery = extras.estimatedDelivery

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
    .single()

  if (error) throw error
  return data as Order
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
