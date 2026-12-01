/**
 * Text normalisation for product copy.
 *
 * Descriptions are written in the admin textarea, so they arrive with blank
 * lines, bullet markers and the occasional stray space. Keep the intentional
 * paragraph/list structure, but remove the noise around it.
 */

/** Collapse runs of spaces/tabs inside one line and trim its ends. */
function normalizeLine(line: string): string {
  return line.replace(/[^\S\r\n]+/g, ' ').trim()
}

/**
 * Normalise a multi-line product description:
 * - normalise Windows line endings
 * - trim each line and collapse repeated spaces/tabs
 * - collapse 3+ blank lines into one blank line (paragraph break)
 * - trim blank lines and spaces from the start and end
 */
export function normalizeProductDescription(value: unknown): string {
  if (typeof value !== 'string') return ''

  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(normalizeLine)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Trim a product name and collapse any repeated whitespace. */
export function normalizeProductName(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

export interface ProductCopy {
  /** One short, readable sentence for the product description. */
  intro: string
  /** Material / detail bullets for the card and detail page. */
  bullets: string[]
}

/**
 * Split admin-written product copy into a short intro and bullet points.
 *
 * Descriptions are written as: optional title line, a short paragraph, then
 * "- item" lines. The title is dropped, the paragraph is kept as the intro,
 * and the "- item" lines become the materials/details bullets. When a
 * description has no bullets, the materials field is split on commas instead.
 */
export function parseProductCopy(
  description: unknown,
  materials: unknown = '',
  title = ''
): ProductCopy {
  const normalizedTitle = normalizeProductName(title).toLowerCase()
  const lines = normalizeProductDescription(description)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const bullets: string[] = []
  const prose: string[] = []

  for (const [index, line] of lines.entries()) {
    const bullet = line.match(/^[-*•–—✨]\s+(.+)$/)
    if (bullet) {
      bullets.push(bullet[1].trim())
      continue
    }

    // The first line is often the product name repeated as a heading.
    if (index === 0 && normalizedTitle && line.toLowerCase() === normalizedTitle) continue

    prose.push(line)
  }

  if (bullets.length === 0 && typeof materials === 'string') {
    bullets.push(
      ...materials
        .split(/[,;]+/)
        .map((part) => part.trim())
        .filter(Boolean)
    )
  }

  return { intro: prose.join(' '), bullets }
}
