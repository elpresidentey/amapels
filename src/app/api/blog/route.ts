import { NextRequest, NextResponse } from 'next/server'
import {
  blogSlugExists,
  createBlogPost,
  listBlogPosts,
  normalizeBlogSlug,
  serializeBlogPost,
} from '@/lib/blog'
import { requireAdmin } from '@/lib/admin-guard'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const category = searchParams.get('category')
    const limit = Math.min(parseInt(searchParams.get('limit') || '20') || 20, 50)
    const page = Math.max(parseInt(searchParams.get('page') || '1') || 1, 1)
    const includeUnpublished = searchParams.get('all') === 'true'

    if (includeUnpublished) {
      const authError = requireAdmin(request)
      if (authError) return authError
    }

    const { posts, total } = await listBlogPosts({
      includeUnpublished,
      category: category || undefined,
      limit,
      page,
    })

    return NextResponse.json({
      posts: posts.map(serializeBlogPost),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    })
  } catch (error) {
    console.error('Blog fetch error:', error)
    return NextResponse.json({ error: 'Failed to fetch posts' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const authError = requireAdmin(request)
  if (authError) return authError

  try {
    const data = await request.json()

    if (!data.title || !data.content || !data.slug) {
      return NextResponse.json(
        { error: 'Title, slug, and content are required' },
        { status: 400 }
      )
    }

    const slug = normalizeBlogSlug(String(data.slug))
    if (!slug) {
      return NextResponse.json({ error: 'Title, slug, and content are required' }, { status: 400 })
    }

    if (await blogSlugExists(slug)) {
      return NextResponse.json({ error: 'A post with this slug already exists' }, { status: 409 })
    }

    const post = await createBlogPost({
      title: String(data.title).trim(),
      slug,
      content: String(data.content),
      excerpt: typeof data.excerpt === 'string' && data.excerpt.trim()
        ? data.excerpt.trim()
        : String(data.content).slice(0, 200),
      author: typeof data.author === 'string' && data.author.trim() ? data.author.trim() : 'AMAPELS',
      category: typeof data.category === 'string' && data.category.trim() ? data.category.trim() : 'News',
      image: typeof data.image === 'string' ? data.image : '',
      tags: Array.isArray(data.tags)
        ? data.tags.filter((tag: unknown): tag is string => typeof tag === 'string' && tag.trim().length > 0).map((tag: string) => tag.trim())
        : [],
      published: data.published ?? true,
    })

    return NextResponse.json({ post: serializeBlogPost(post) }, { status: 201 })
  } catch (error: any) {
    console.error('Blog create error:', error)
    if (error?.code === '23505') {
      return NextResponse.json({ error: 'A post with this slug already exists' }, { status: 409 })
    }
    const detail = error?.message || ''
    return NextResponse.json(
      { error: 'Failed to create post', ...(detail ? { detail } : {}) },
      { status: 500 }
    )
  }
}
