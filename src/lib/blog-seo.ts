import { cache } from "react"
import { getBlogPostBySlug } from "@/lib/blog"

export type PostSeo = {
  title: string
  slug: string
  excerpt: string
  image?: string
  author?: string
  category?: string
  publishedAt?: string
  updatedAt?: string
}

function toIso(value?: string | Date | null): string | undefined {
  if (!value) return undefined
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

/** Published post for metadata/structured data. Never throws. */
export const getPostForSeo = cache(async (slug: string): Promise<PostSeo | null> => {
  try {
    const post = await getBlogPostBySlug(slug, { publishedOnly: true })
    if (!post?.title) return null

    return {
      title: post.title,
      slug: post.slug || slug,
      excerpt: (post.excerpt || "").replace(/\s+/g, " ").slice(0, 160),
      image: post.image || undefined,
      author: post.author || "AMAPELS",
      category: post.category || undefined,
      publishedAt: toIso(post.published_at || post.created_at),
      updatedAt: toIso(post.updated_at || post.published_at || post.created_at),
    }
  } catch {
    return null
  }
})
