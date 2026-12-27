import { NextRequest, NextResponse } from 'next/server'
import { getBlogPostBySlug, serializeBlogPost } from '@/lib/blog'

export const dynamic = 'force-dynamic'

export async function GET(
  request: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const post = await getBlogPostBySlug(params.slug, { publishedOnly: true })

    if (!post) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 })
    }

    return NextResponse.json({ post: serializeBlogPost(post) })
  } catch (error) {
    console.error('Blog slug fetch error:', error)
    return NextResponse.json({ error: 'Failed to fetch post' }, { status: 500 })
  }
}
