'use client'

import { useEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import Image from 'next/image'
import Link from 'next/link'
import { Check, Heart, Plus } from 'lucide-react'
import type { ProductData } from '@/lib/productTypes'
import { parseProductCopy } from '@/lib/productText'
import { useCartStore } from '@/store/newCartStore'

interface ProductCardProps {
  product: ProductData
  index?: number
}

const FALLBACK_IMAGE = '/images/sabrianna-Y_bxfTa_iUA-unsplash.webp'
const ease = [0.22, 1, 0.36, 1] as const

export function ProductCardSkeleton() {
  return (
    <div
      className="animate-pulse rounded-[22px] border border-gold/15 bg-chrome p-1.5 shadow-[0_10px_28px_rgba(12,10,8,0.04)] sm:rounded-[24px] sm:p-2"
      role="status"
      aria-label="Loading product"
    >
      <div className="aspect-[4/5] w-full rounded-[16px] bg-ink/[0.04] sm:rounded-[18px]" />
      <div className="space-y-3 px-1.5 pb-3 pt-4 sm:px-2.5 sm:pb-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="h-2 w-1/3 rounded-full bg-ink/[0.05]" />
          <div className="h-2 w-1/5 rounded-full bg-ink/[0.04]" />
        </div>
        <div className="h-5 w-4/5 rounded-full bg-ink/[0.05]" />
        <div className="flex gap-1.5">
          <div className="h-5 w-16 rounded-full bg-ink/[0.04]" />
          <div className="h-5 w-14 rounded-full bg-ink/[0.04]" />
        </div>
        <div className="flex flex-col gap-2 pt-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="h-4 w-1/3 rounded-full bg-ink/[0.05]" />
          <div className="h-8 w-full rounded-full bg-ink/[0.05] lg:w-24" />
        </div>
      </div>
      <span className="sr-only">Loading product details</span>
    </div>
  )
}

export default function ProductCard({ product, index = 0 }: ProductCardProps) {
  const { addItem, openCart } = useCartStore()
  const prefersReducedMotion = useReducedMotion()
  const [wishlisted, setWishlisted] = useState(false)
  const [addedToCart, setAddedToCart] = useState(false)
  const addedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (addedTimer.current) clearTimeout(addedTimer.current)
    }
  }, [])

  const productHref = `/shop/${product._id}`
  const primaryImage = product.images?.[0] || FALLBACK_IMAGE
  const otherImage = product.images?.slice(1).find((img) => img && img !== primaryImage)
  const hoverImage = otherImage || primaryImage
  const hasSwap = Boolean(otherImage)
  const { bullets } = parseProductCopy(product.description, product.materials || product.material, product.name)
  const cardChips = bullets.slice(0, 2)
  // Inventory: unavailable is the admin's manual switch; sold out is stock = 0.
  const unavailable = product.available === false
  const soldOut = !unavailable && product.stock === 0
  const notPurchasable = unavailable || soldOut
  const lowStock = !notPurchasable && product.stock != null && product.stock > 0 && product.stock <= 3

  const stockState = unavailable
    ? { label: 'Unavailable', dot: 'bg-danger', tone: 'text-danger' }
    : soldOut
      ? { label: 'Sold out', dot: 'bg-ink/40', tone: 'text-ink/55' }
      : lowStock
        ? { label: `Only ${product.stock} left`, dot: 'bg-gold-ink', tone: 'text-gold-ink' }
        : product.stock != null && product.stock > 0
          ? { label: 'In stock', dot: 'bg-success', tone: 'text-success' }
          : null

  const handleToggleWishlist = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setWishlisted((prev) => !prev)
  }

  const handleAddToCart = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (notPurchasable) return
    addItem(
      {
        id: product._id,
        name: product.name,
        price: product.price,
        image: primaryImage,
        category: product.category,
        size: 'Standard',
        color: 'Default',
      },
      1
    )
    setAddedToCart(true)
    openCart()
    if (addedTimer.current) clearTimeout(addedTimer.current)
    addedTimer.current = setTimeout(() => setAddedToCart(false), 2000)
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 22 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-40px' }}
      transition={{
        duration: prefersReducedMotion ? 0.15 : 0.55,
        delay: prefersReducedMotion ? 0 : Math.min(index * 0.05, 0.25),
        ease,
      }}
      className="group relative flex h-full w-full flex-col rounded-[22px] border border-gold/20 bg-chrome p-1.5 shadow-[0_10px_28px_rgba(12,10,8,0.04)] transition-[transform,box-shadow,border-color] duration-500 hover:-translate-y-1 hover:border-gold/40 hover:shadow-[0_20px_46px_rgba(12,10,8,0.09)] sm:rounded-[24px] sm:p-2"
      role="article"
      aria-label={`${product.name}, ${product.category}, ${product.price}`}
    >
      <div className="relative w-full overflow-hidden rounded-[16px] bg-surface-2 sm:rounded-[18px]" style={{ aspectRatio: '4/5' }}>
        <Link
          href={productHref}
          className="absolute inset-0 z-0 block focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-gold"
          aria-label={`View ${product.name} — ${product.price}`}
          tabIndex={0}
        >
          <Image
            src={primaryImage}
            alt={product.name}
            fill
            sizes="(max-width: 640px) 100vw, (max-width: 768px) 50vw, (max-width: 1024px) 50vw, 33vw"
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', maxWidth: 'none', objectFit: 'cover', objectPosition: 'center' }}
            className={`transition-all duration-700 ease-out group-hover:scale-[1.04] ${hasSwap ? 'group-hover:opacity-0' : ''}`}
            loading={index < 4 ? 'eager' : 'lazy'}
            quality={80}
          />
          {hasSwap ? (
            <Image
              src={hoverImage}
              alt=""
              aria-hidden
              fill
              sizes="(max-width: 640px) 100vw, (max-width: 768px) 50vw, (max-width: 1024px) 50vw, 33vw"
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', maxWidth: 'none', objectFit: 'cover', objectPosition: 'center' }}
              className="opacity-0 transition-all duration-700 ease-out group-hover:scale-[1.04] group-hover:opacity-100"
              loading="lazy"
              quality={80}
            />
          ) : null}
        </Link>

        <div className="pointer-events-none absolute left-2.5 top-2.5 z-20 flex flex-col items-start gap-1.5 sm:left-3 sm:top-3">
          {product.featured && (
            <span className="rounded-full border border-gold/25 bg-paper/95 px-2.5 py-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-gold-ink shadow-sm backdrop-blur-md sm:text-[10px]">
              Featured
            </span>
          )}
          {notPurchasable && (
            <span
              className={`rounded-full px-2.5 py-1 text-[9px] font-semibold uppercase tracking-[0.16em] shadow-sm sm:text-[10px] ${
                soldOut ? 'bg-ink text-on-ink' : 'bg-danger text-paper'
              }`}
            >
              {soldOut ? 'Sold out' : 'Unavailable'}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={handleToggleWishlist}
          aria-label={wishlisted ? `Remove ${product.name} from wishlist` : `Add ${product.name} to wishlist`}
          aria-pressed={wishlisted}
          className={`absolute right-2.5 top-2.5 z-20 flex h-9 w-9 items-center justify-center rounded-full border border-ink/[0.06] shadow-[0_2px_10px_rgba(12,10,8,0.08)] backdrop-blur-md transition-all duration-300 hover:scale-105 sm:right-3 sm:top-3 sm:h-10 sm:w-10 ${
            wishlisted ? 'bg-chrome' : 'bg-chrome/90 hover:bg-chrome'
          }`}
        >
          <Heart
            size={15}
            strokeWidth={1.6}
            className={`transition-colors duration-300 ${wishlisted ? 'fill-gold text-gold-ink' : 'text-ink/55'}`}
          />
        </button>
      </div>

      <div className="flex flex-1 flex-col px-1 pb-2.5 pt-3.5 sm:px-2 sm:pb-3.5 sm:pt-4">
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 truncate text-[9px] font-semibold uppercase tracking-[0.18em] text-ink/55 sm:text-[10px] sm:tracking-[0.22em]">
            {product.category}
          </p>
          {stockState && (
            <span
              className={`flex shrink-0 items-center gap-1.5 text-[9px] font-medium uppercase tracking-[0.1em] sm:text-[10px] ${stockState.tone}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${stockState.dot}`} />
              <span>{stockState.label}</span>
            </span>
          )}
        </div>

        <Link href={productHref} className="mt-2 block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold">
          <h3 className="line-clamp-2 min-h-[2.5rem] font-serif text-[16px] font-normal leading-[1.25] text-ink transition-colors duration-300 group-hover:text-gold-ink sm:min-h-[2.9rem] sm:text-[17px] lg:text-[18px]">
            {product.name}
          </h3>
        </Link>

        <div className={`mt-2 flex min-h-[1.5rem] flex-wrap content-start gap-1.5 ${cardChips.length === 0 ? 'hidden' : ''}`}>
          {cardChips.map((chip) => (
            <span
              key={chip}
              title={chip}
              className="max-w-full truncate rounded-full bg-surface-2 px-2 py-1 text-[9px] font-medium leading-none tracking-[0.02em] text-ink/65 sm:px-2.5 sm:text-[10px]"
            >
              {chip}
            </span>
          ))}
        </div>

        <div className="mt-auto flex flex-col gap-2 pt-3.5 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
          <p className="whitespace-nowrap text-[15px] font-semibold tracking-wide text-ink sm:text-[16px] lg:text-[17px]">
            {product.price}
          </p>
          {notPurchasable ? (
            <button
              type="button"
              disabled
              aria-label={soldOut ? `${product.name} is sold out` : `${product.name} is unavailable`}
              className="inline-flex w-full cursor-not-allowed items-center justify-center rounded-full bg-ink/[0.07] px-3 py-2 text-[9px] font-semibold uppercase tracking-[0.12em] text-ink/50 sm:text-[10px] sm:tracking-[0.14em] lg:w-auto lg:px-3.5"
            >
              {soldOut ? 'Sold out' : 'Unavailable'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleAddToCart}
              aria-label={addedToCart ? `${product.name} added to bag` : `Add ${product.name} to bag`}
              className={`inline-flex w-full items-center justify-center gap-1.5 rounded-full px-3 py-2 text-[9px] font-semibold uppercase tracking-[0.12em] shadow-sm transition-all duration-300 active:scale-[0.97] sm:text-[10px] sm:tracking-[0.14em] lg:w-auto lg:px-3.5 ${
                addedToCart
                  ? 'bg-success text-paper'
                  : 'bg-ink text-on-ink hover:bg-gold hover:text-black-dark hover:shadow-[0_6px_16px_rgba(196,163,90,0.25)]'
              }`}
            >
              {addedToCart ? (
                <Check size={12} strokeWidth={1.9} />
              ) : (
                <Plus size={12} strokeWidth={1.9} />
              )}
              <span aria-live="polite">{addedToCart ? 'Added' : 'Add to bag'}</span>
            </button>
          )}
        </div>
      </div>
    </motion.div>
  )
}
