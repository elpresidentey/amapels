'use client'

import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, Plus, Minus, ShoppingBag, Trash2 } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useCartStore } from '@/store/newCartStore'
import { calculateOrderTotals, formatNaira } from '@/lib/pricing'

export default function NewCart() {
  const [mounted, setMounted] = useState(false)
  const {
    items,
    isOpen,
    isLoaded,
    closeCart,
    removeItem,
    updateQuantity,
    clearCart,
    getTotalItems,
    getSubtotal,
  } = useCartStore()

  useEffect(() => {
    setMounted(true)
  }, [])

  // Lock body scroll when cart is open
  useEffect(() => {
    if (!mounted) return
    if (isOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [isOpen, mounted])

  if (!mounted || !isLoaded) {
    return null
  }

  const subtotal = getSubtotal()
  const totals = calculateOrderTotals({ subtotal })
  const tax = totals.tax
  const total = totals.total
  const itemCount = getTotalItems()

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            onClick={closeCart}
            className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 280 }}
            className="fixed right-0 top-0 z-50 flex h-full w-full flex-col overflow-hidden bg-chrome shadow-editorial-lg sm:max-w-md lg:max-w-lg"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-ink/[0.06] px-5 py-5 sm:px-7 sm:py-6">
              <div>
                <p className="text-[10px] font-medium uppercase tracking-[0.28em] text-ink/60">
                  Your Bag
                </p>
                <h2 className="mt-1 font-serif text-xl font-light text-ink sm:text-2xl">
                  Bag{itemCount > 0 ? ` · ${itemCount}` : ''}
                </h2>
              </div>
              <button
                onClick={closeCart}
                className="flex h-10 w-10 items-center justify-center rounded-full border border-ink/10 text-ink/65 transition-colors hover:border-ink/25 hover:text-ink"
                aria-label="Close bag"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            {/* Items */}
            <div className="flex-1 overflow-y-auto">
              {items.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
                  <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-full border border-ink/8">
                    <ShoppingBag size={24} strokeWidth={1.25} className="text-ink/60" />
                  </div>
                  <h3 className="font-serif text-xl font-light text-ink">Your bag is empty</h3>
                  <p className="mt-2 max-w-xs text-sm text-ink/65">
                    Discover our collection of refined Nigerian jewelry.
                  </p>
                  <Link
                    href="/shop"
                    onClick={closeCart}
                    className="btn-premium mt-8 bg-ink px-7 py-3.5 text-[10px] font-medium uppercase tracking-[0.22em] text-on-ink transition-colors hover:bg-ink/85"
                  >
                    Shop Now
                  </Link>
                </div>
              ) : (
                <div className="space-y-1 px-4 py-4 sm:px-6 sm:py-5">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="flex gap-4 border-b border-ink/[0.05] py-4 last:border-0"
                    >
                      <div className="relative h-20 w-16 shrink-0 overflow-hidden bg-surface-2 sm:h-24 sm:w-20">
                        <Image
                          src={item.image}
                          alt={item.name}
                          fill
                          sizes="80px"
                          className="object-cover"
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[9px] font-medium uppercase tracking-[0.2em] text-ink/60">
                              {item.category}
                            </p>
                            <h4 className="mt-1 line-clamp-2 font-serif text-base font-light text-ink">
                              {item.name}
                            </h4>
                          </div>
                          <button
                            onClick={() => removeItem(item.id)}
                            className="shrink-0 p-1.5 text-ink/60 transition-colors hover:text-ink"
                            aria-label={`Remove ${item.name}`}
                          >
                            <Trash2 size={14} strokeWidth={1.5} />
                          </button>
                        </div>

                        <div className="mt-3 flex items-center justify-between">
                          <span className="text-sm font-medium text-gold-ink">{item.price}</span>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => updateQuantity(item.id, item.quantity - 1)}
                              className="flex h-7 w-7 items-center justify-center border border-ink/10 text-ink/65 transition-colors hover:border-ink/25 hover:text-ink"
                              aria-label="Decrease quantity"
                            >
                              <Minus size={12} strokeWidth={1.5} />
                            </button>
                            <span className="min-w-[1.25rem] text-center text-sm text-ink">
                              {item.quantity}
                            </span>
                            <button
                              onClick={() => updateQuantity(item.id, item.quantity + 1)}
                              className="flex h-7 w-7 items-center justify-center border border-ink/10 text-ink/65 transition-colors hover:border-ink/25 hover:text-ink"
                              aria-label="Increase quantity"
                            >
                              <Plus size={12} strokeWidth={1.5} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Footer */}
            {items.length > 0 && (
              <div className="border-t border-ink/[0.06] bg-surface-2/40 px-5 py-5 sm:px-7 sm:py-6">
                <div className="mb-5 space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-ink/65">Subtotal</span>
                    <span className="text-ink tabular-nums">{formatNaira(subtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink/65">VAT (7.5%)</span>
                    <span className="text-ink tabular-nums">{formatNaira(tax)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink/65">Delivery</span>
                    <span className="text-ink/70">Calculated at checkout</span>
                  </div>
                  <div className="flex justify-between border-t border-ink/[0.06] pt-3 font-medium">
                    <span className="text-ink">Total before delivery</span>
                    <span className="text-ink tabular-nums">{formatNaira(total)}</span>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <Link
                    href="/checkout"
                    onClick={closeCart}
                    className="btn-premium block w-full bg-ink py-3.5 text-center text-[10px] font-medium uppercase tracking-[0.22em] text-on-ink transition-colors hover:bg-ink/85"
                  >
                    Proceed to Checkout
                  </Link>
                  <div className="flex gap-2.5">
                    <Link
                      href="/cart"
                      onClick={closeCart}
                      className="btn-premium flex-1 border border-ink/15 py-2.5 text-center text-[10px] font-medium uppercase tracking-[0.18em] text-ink transition-colors hover:border-ink/30"
                    >
                      View Bag
                    </Link>
                    <button
                      onClick={clearCart}
                      className="flex-1 border border-ink/10 py-2.5 text-[10px] font-medium uppercase tracking-[0.18em] text-ink/60 transition-colors hover:border-ink/20 hover:text-ink"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  )
}
