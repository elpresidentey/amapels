// Journal posts stored in Supabase (`public.blog_posts`).
//
// Replaces the old MongoDB BlogPost model. `serializeBlogPost` keeps the
// `_id` + camelCase field shape the admin UI and journal pages already expect.

import { supabase } from './supabase'

export interface BlogPostRow {
  id: string
  title: string
  slug: string
  content: string
  excerpt: string
  author: string
  category: string
  image: string
  tags: string[]
  published: boolean
  published_at: string | null
  created_at: string
  updated_at: string
}

export interface SerializedBlogPost {
  _id: string
  id: string
  title: string
  slug: string
  content: string
  excerpt: string
  author: string
  category: string
  image: string
  tags: string[]
  published: boolean
  publishedAt?: string
  createdAt: string
  updatedAt: string
}

export interface BlogPostWriteInput {
  title?: string
  slug?: string
  content?: string
  excerpt?: string
  author?: string
  category?: string
  image?: string
  tags?: unknown
  published?: boolean
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isBlogPostId(value: string): boolean {
  return UUID_PATTERN.test(value)
}

export function normalizeBlogSlug(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '-')
}

function cleanString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback
}

function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const tags: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const tag = entry.trim()
    if (tag && !tags.includes(tag)) tags.push(tag)
  }
  return tags
}

export function serializeBlogPost(row: BlogPostRow): SerializedBlogPost {
  return {
    _id: row.id,
    id: row.id,
    title: row.title,
    slug: row.slug,
    content: row.content,
    excerpt: row.excerpt,
    author: row.author,
    category: row.category,
    image: row.image,
    tags: Array.isArray(row.tags) ? row.tags : [],
    published: Boolean(row.published),
    publishedAt: row.published_at || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function listBlogPosts(options: {
  category?: string | null
  includeUnpublished?: boolean
  limit?: number
  page?: number
}): Promise<{ posts: BlogPostRow[]; total: number }> {
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 20), 1), 50)
  const page = Math.max(Math.floor(options.page ?? 1), 1)
  const offset = (page - 1) * limit

  let query = supabase.from('blog_posts').select('*', { count: 'exact' })
  if (!options.includeUnpublished) query = query.eq('published', true)
  if (options.category) query = query.eq('category', options.category)

  const { data, error, count } = await query
    .order('published_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1)

  if (error) throw error
  return { posts: (data || []) as BlogPostRow[], total: count || 0 }
}

export async function getBlogPostById(id: string): Promise<BlogPostRow | null> {
  if (!isBlogPostId(id)) return null
  const { data, error } = await supabase
    .from('blog_posts')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return (data as BlogPostRow | null) || null
}

export async function getBlogPostBySlug(
  slug: string,
  options?: { publishedOnly?: boolean }
): Promise<BlogPostRow | null> {
  if (!slug) return null
  let query = supabase.from('blog_posts').select('*').eq('slug', slug)
  if (options?.publishedOnly !== false) query = query.eq('published', true)
  const { data, error } = await query.maybeSingle()
  if (error) throw error
  return (data as BlogPostRow | null) || null
}

export async function blogSlugExists(slug: string, excludeId?: string): Promise<boolean> {
  let query = supabase.from('blog_posts').select('id').eq('slug', slug)
  if (excludeId) query = query.neq('id', excludeId)
  const { data, error } = await query.limit(1).maybeSingle()
  if (error) throw error
  return Boolean(data)
}

export async function createBlogPost(input: {
  title: string
  slug: string
  content: string
  excerpt: string
  author: string
  category: string
  image: string
  tags: string[]
  published: boolean
}): Promise<BlogPostRow> {
  const { data, error } = await supabase
    .from('blog_posts')
    .insert([
      {
        title: input.title,
        slug: input.slug,
        content: input.content,
        excerpt: input.excerpt,
        author: input.author,
        category: input.category,
        image: input.image,
        tags: input.tags,
        published: input.published,
        ...(input.published ? { published_at: new Date().toISOString() } : {}),
      },
    ])
    .select()
    .single()
  if (error) throw error
  return data as BlogPostRow
}

export async function updateBlogPost(
  id: string,
  input: BlogPostWriteInput
): Promise<BlogPostRow | null> {
  if (!isBlogPostId(id)) return null

  const patch: Record<string, unknown> = {}
  if (input.title !== undefined) patch.title = cleanString(input.title)
  if (input.slug !== undefined) patch.slug = normalizeBlogSlug(String(input.slug))
  if (input.content !== undefined) patch.content = typeof input.content === 'string' ? input.content : String(input.content ?? '')
  if (input.excerpt !== undefined) patch.excerpt = cleanString(input.excerpt)
  if (input.author !== undefined) patch.author = cleanString(input.author, 'AMAPELS')
  if (input.category !== undefined) patch.category = cleanString(input.category, 'News')
  if (input.image !== undefined) patch.image = typeof input.image === 'string' ? input.image : ''
  if (input.tags !== undefined) patch.tags = cleanTags(input.tags)
  if (input.published !== undefined) patch.published = Boolean(input.published)
  if (patch.published === true) patch.published_at = new Date().toISOString()

  if (Object.keys(patch).length === 0) return getBlogPostById(id)

  // Fill published_at only when the post has never been published.
  if (patch.published === true) {
    const { data: existing } = await supabase
      .from('blog_posts')
      .select('published_at')
      .eq('id', id)
      .maybeSingle()
    if (existing?.published_at) {
      delete patch.published_at
    }
  }

  const { data, error } = await supabase
    .from('blog_posts')
    .update(patch)
    .eq('id', id)
    .select()
    .maybeSingle()
  if (error) throw error
  return (data as BlogPostRow | null) || null
}

export async function deleteBlogPost(id: string): Promise<boolean> {
  if (!isBlogPostId(id)) return false
  const { data, error } = await supabase
    .from('blog_posts')
    .delete()
    .eq('id', id)
    .select('id')
    .maybeSingle()
  if (error) throw error
  return Boolean(data)
}

/** Published posts for the sitemap (newest first, capped). */
export async function getBlogPostSitemapEntries(limit = 200): Promise<
  Array<{ slug: string; updatedAt: string | null; publishedAt: string | null }>
> {
  const { data, error } = await supabase
    .from('blog_posts')
    .select('slug, updated_at, published_at')
    .eq('published', true)
    .order('published_at', { ascending: false, nullsFirst: false })
    .limit(Math.min(Math.max(limit, 1), 500))
  if (error) throw error
  return ((data || []) as Array<{ slug: string; updated_at: string | null; published_at: string | null }>).map(
    (row) => ({
      slug: row.slug,
      updatedAt: row.updated_at,
      publishedAt: row.published_at,
    })
  )
}
