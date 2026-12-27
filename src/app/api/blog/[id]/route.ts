import { NextRequest, NextResponse } from 'next/server'
import {
  blogSlugExists,
  deleteBlogPost,
  getBlogPostById,
  normalizeBlogSlug,
  serializeBlogPost,
  updateBlogPost,
} from '@/lib/blog'
import { requireAdmin } from '@/lib/admin-guard'

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const post = await getBlogPostById(params.id)
    if (!post) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 })
    }
    return NextResponse.json({ post: serializeBlogPost(post) })
  } catch (error) {
    console.error('Blog fetch error:', error)
    return NextResponse.json({ error: 'Failed to fetch post' }, { status: 500 })
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authError = requireAdmin(request)
  if (authError) return authError

  try {
    const data = await request.json()

    if (data.slug !== undefined) {
      const slug = normalizeBlogSlug(String(data.slug))
      if (!slug) {
        return NextResponse.json({ error: 'Slug is required' }, { status: 400 })
      }
      if (await blogSlugExists(slug, params.id)) {
        return NextResponse.json({ error: 'Slug already in use' }, { status: 409 })
      }
      data.slug = slug
    }

    const post = await updateBlogPost(params.id, data)
    if (!post) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 })
    }

    return NextResponse.json({ post: serializeBlogPost(post) })
  } catch (error: any) {
    console.error('Blog update error:', error)
    if (error?.code === '23505') {
      return NextResponse.json({ error: 'Slug already in use' }, { status: 409 })
    }
    return NextResponse.json({ error: 'Failed to update post' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const authError = requireAdmin(request)
  if (authError) return authError

  try {
    const deleted = await deleteBlogPost(params.id)
    if (!deleted) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 })
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Blog delete error:', error)
    return NextResponse.json({ error: 'Failed to delete post' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
