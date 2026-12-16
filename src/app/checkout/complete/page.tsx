'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { AlertCircle, ArrowRight, Check, Lock } from 'lucide-react'
import { useCartStore } from '@/store/newCartStore'
import { useCheckoutStore } from '@/store/checkoutStore'
import { formatNaira } from '@/lib/pricing'

interface VerifiedOrder {
  orderNumber: string
  trackingNumber: string | null
  paymentReference: string | null
  customerName: string
  customerEmail: string
  customerPhone: string
  items: Array<{ name: string; quantity: number; price: number }>
  shippingAddress: {
    street: string
    city: string
    state: string
    postalCode?: string
    country: string
  }
  subtotal: number
  shippingCost: number
  tax: number
  total: number
}

function CompleteContent() {
  const searchParams = useSearchParams()
  const checkoutId = searchParams.get('checkout_id') || ''
  const clearCart = useCartStore((state) => state.clearCart)
  const resetCheckout = useCheckoutStore((state) => state.resetCheckout)

  const [status, setStatus] = useState<'checking' | 'error'>('checking')
  const [message, setMessage] = useState('Confirming your payment…')
  const startedRef = useRef(false)

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true

    if (!checkoutId) {
      setStatus('error')
      setMessage('This page is missing its payment reference. If you were charged, please contact support with your order email.')
      return
    }

    let cancelled = false

    const verify = async () => {
      for (let attempt = 0; attempt < 14; attempt++) {
        try {
          const response = await fetch('/api/bachs/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ checkoutId }),
          })

          const result = await response.json().catch(() => ({} as any))

          if (response.ok && result?.success && result?.order) {
            if (cancelled) return
            const order = result.order as VerifiedOrder
            redirectToConfirmation(order)
            return
          }

          if (response.status !== 409) {
            if (cancelled) return
            setStatus('error')
            setMessage(result?.error || 'We could not confirm this payment. If you were charged, please contact support.')
            return
          }
        } catch (error) {
          console.error('Payment confirmation attempt failed:', error)
        }

        await new Promise((resolve) => setTimeout(resolve, 1500))
      }

      if (!cancelled) {
        setStatus('error')
        setMessage('Your payment is still being confirmed. Check your email for the order confirmation, or contact support with your payment reference.')
      }
    }

    const redirectToConfirmation = (order: VerifiedOrder) => {
      const orderNumber = order.orderNumber
      const trackingNumber =
        order.trackingNumber ||
        `TRK-${String(orderNumber).replace(/[^a-zA-Z0-9]/g, '').toUpperCase()}-${Date.now().toString().slice(-6)}`

      try {
        sessionStorage.setItem(
          'lastOrder',
          JSON.stringify({
            customerName: order.customerName,
            customerPhone: order.customerPhone,
            items: order.items.map((item) => ({
              name: item.name,
              quantity: item.quantity,
              price: item.price,
            })),
            shippingAddress: order.shippingAddress,
            subtotal: order.subtotal,
            shippingCost: order.shippingCost,
            tax: order.tax,
          })
        )
      } catch {}

      const params = new URLSearchParams({
        ref: orderNumber,
        tracking: trackingNumber,
        payment_ref: order.paymentReference || '',
        amount: formatNaira(order.total),
        email: order.customerEmail,
        newsletter: '0',
      })

      clearCart()
      resetCheckout()
      window.location.replace(`/order-confirmation?${params.toString()}`)
    }

    verify()

    return () => {
      cancelled = true
    }
  }, [checkoutId, clearCart, resetCheckout])

  return (
    <div className="min-h-[70vh] bg-paper pt-28 pb-16 flex items-center justify-center px-4">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md bg-chrome rounded-3xl border border-gold/30 p-8 text-center"
      >
        {status === 'checking' ? (
          <>
            <div className="w-14 h-14 mx-auto mb-5 rounded-full bg-gold/10 flex items-center justify-center">
              <Lock size={22} className="text-gold-ink" />
            </div>
            <h1 className="font-serif text-2xl text-ink mb-3">Confirming payment</h1>
            <div className="w-6 h-6 border-2 border-ink border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <p className="text-ink/70 text-sm">{message}</p>
          </>
        ) : (
          <>
            <div className="w-14 h-14 mx-auto mb-5 rounded-full bg-danger/10 flex items-center justify-center">
              <AlertCircle size={22} className="text-danger" />
            </div>
            <h1 className="font-serif text-2xl text-ink mb-3">Payment not confirmed</h1>
            <p className="text-ink/70 text-sm mb-6">{message}</p>
            <div className="flex flex-col sm:flex-row gap-3">
              <Link
                href="/contact"
                className="flex-1 inline-flex items-center justify-center gap-2 border border-ink text-ink py-3 px-4 text-xs font-medium uppercase tracking-wider rounded-xl hover:bg-gold hover:text-black-dark transition-colors"
              >
                Contact support
              </Link>
              <Link
                href="/shop"
                className="flex-1 inline-flex items-center justify-center gap-2 bg-ink text-on-ink py-3 px-4 text-xs font-medium uppercase tracking-wider rounded-xl hover:bg-gold hover:text-black-dark transition-colors"
              >
                Keep shopping
                <ArrowRight size={14} />
              </Link>
            </div>
          </>
        )}

        {status === 'checking' && (
          <div className="mt-6 flex items-center justify-center gap-2 text-xs text-ink/60">
            <Check size={12} />
            Your order is only marked paid once Bachs confirms it.
          </div>
        )}
      </motion.div>
    </div>
  )
}

export default function CheckoutCompletePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[70vh] bg-paper pt-28 pb-16 flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-ink border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <CompleteContent />
    </Suspense>
  )
}
