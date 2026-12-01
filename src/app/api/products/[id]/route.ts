import { NextRequest, NextResponse } from 'next/server'
import { getProduct, supabase, getProductImages, normalizeStock, normalizeAvailable } from '@/lib/supabase'
import { isShopifyConfigured, getShopifyProductById } from '@/lib/shopify'
import { requireAdmin } from '@/lib/admin-guard'
import { getProductFinish } from '@/lib/productFinish'
import { normalizeProductDescription, normalizeProductName } from '@/lib/productText'

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    // 1. Shopify first when configured (accepts handle, numeric id, or gid)
    if (isShopifyConfigured()) {
      try {
        const shopifyProduct = await getShopifyProductById(params.id)
        if (shopifyProduct) {
          return NextResponse.json({ success: true, data: shopifyProduct, source: 'shopify' })
        }
      } catch (error) {
        console.log('Shopify single-product fetch failed:', (error as Error).message)
      }
    }

    if (!supabase) {
      return NextResponse.json(
        { success: false, error: 'The product database is not configured.' },
        { status: 503 }
      )
    }

    try {
      const product = await getProduct(params.id)

      // Transform Supabase product to match frontend format
      const transformedProduct = {
        _id: product.id,
        name: product.name,
        price: `₦${product.price.toLocaleString()}`,
        category: product.category as any,
        story: 'Picked in Abuja',
        material: product.description?.split('.')[0] || 'Premium materials',
        description: product.description || '',
        details: ['Made with care', 'Premium quality materials', 'Beautiful gift packaging'],
        materials: product.description?.includes('gold') ? 'Gold-plated brass' : 'Premium materials',
        care: 'Store in dry place. Wipe with soft cloth.',
        options: ['Standard'],
        images: getProductImages(product),
        stock: product.stock ?? null,
        available: product.available ?? true,
        featured: product.featured,
        finish: getProductFinish({ name: product.name, description: product.description || '' }),
        createdAt: product.created_at,
        updatedAt: product.updated_at
      }

      return NextResponse.json({
        success: true,
        data: transformedProduct,
        source: 'supabase',
      })
    } catch (error) {
      // Supabase query failed, product might not exist
    }

    return NextResponse.json(
      { success: false, error: 'Product not found' },
      { status: 404 }
    )
  } catch (error) {
    return NextResponse.json(
      { success: false, error: (error as Error).message },
      { status: 404 }
    )
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authError = requireAdmin(request)
  if (authError) return authError

  try {
    if (!supabase) {
      return NextResponse.json({
        success: false,
        error: 'Database not configured'
      }, { status: 500 })
    }
    
    const body = await request.json()
    
    // Extract price number from string
    const priceString = body.price.replace(/[₦,]/g, '').trim()
    const priceNumber = parseFloat(priceString)

    // Collect all image URLs (support multiple angles)
    const imageUrls = Array.isArray(body.images)
      ? body.images.filter((img: string) => img && img.trim())
      : []
    
    const name = normalizeProductName(body.name)
    const description = normalizeProductDescription(body.description)

    const { data: product, error } = await supabase
      .from('products')
      .update({
        name,
        description,
        price: priceNumber,
        image: imageUrls[0] || null,
        images: imageUrls,
        category: body.category,
        // Allow 0 (= sold out) and empty (= not counted); never fall back to a
        // placeholder like the old `body.stock || 100` did.
        stock: normalizeStock(body.stock),
        available: normalizeAvailable(body.available),
        featured: body.featured || false
      })
      .eq('id', params.id)
      .select()
      .single()
    
    if (error) throw error
    
    if (!product) {
      return NextResponse.json(
        { success: false, error: 'Product not found' },
        { status: 404 }
      )
    }
    
    return NextResponse.json({
      success: true,
      data: {
        _id: product.id,
        ...body,
        name,
        description,
        updatedAt: product.updated_at
      },
      message: 'Product updated successfully!'
    })
  } catch (error) {
    return NextResponse.json(
      { success: false, error: (error as Error).message },
      { status: 400 }
    )
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authError = requireAdmin(request)
  if (authError) return authError

  try {
    if (!supabase) {
      return NextResponse.json({
        success: false,
        error: 'Database not configured'
      }, { status: 500 })
    }
    
    const { error } = await supabase
      .from('products')
      .delete()
      .eq('id', params.id)
    
    if (error) throw error
    
    return NextResponse.json({
      success: true,
      data: {},
      message: 'Product deleted successfully!'
    })
  } catch (error) {
    return NextResponse.json(
      { success: false, error: (error as Error).message },
      { status: 400 }
    )
  }
}

export const dynamic = 'force-dynamic'
