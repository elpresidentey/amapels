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
  id?: string
  orderNumber: string
  trackingNumber: string | null
  estimatedDelivery?: string | null
  paymentReference: string | null
  customerName: string
  customerEmail: string
  customerPhone: string
  items: Array<{ name: string; quantity: number; price: number }>
  shippingAddress: {
    street: string
    city?: string
    area?: string
    landmark?: string
    state: string
    postalCode?: string
    country: string
  }
  recipientName?: string | null
  recipientPhone?: string | null
  giftNote?: string | null
  deliveryZoneName?: string | null
  deliveryOption?: string | null
  deliveryOptionLabel?: string | null
  deliveryEtaLabel?: string | null
  deliveryArea?: string | null
  deliveryLandmark?: string | null
  subtotal: number
  shippingCost: number
  discountTotal?: number
  tax: number
  total: number
}

function CompleteContent() {
  const searchParams = useSearchParams()
  const checkoutId = searchParams.get('checkout_id') || ''
  const reference = searchParams.get('reference') || searchParams.get('payment_ref') || ''
  const newsletter = searchParams.get('newsletter') === '1' ? '1' : '0'
  const clearCart = useCartStore((state) => state.clearCart)
  const resetCheckout = useCheckoutStore((state) => state.resetCheckout)

  const [status, setStatus] = useState<'checking' | 'error'>('checking')
  const [message, setMessage] = useState('Confirming your payment…')
  const startedRef = useRef(false)

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true

    if (!checkoutId && !reference) {
      setStatus('error')
      setMessage(
        'This page is missing its payment reference. If you were charged, please contact support with your order email.'
      )
      return
    }

    let cancelled = false

    const redirectToConfirmation = (order: VerifiedOrder) => {
      const orderNumber = order.orderNumber
      const trackingNumber =
        order.trackingNumber ||
        `TRK-${String(orderNumber)
          .replace(/[^a-zA-Z0-9]/g, '')
          .toUpperCase()}-${Date.now().toString().slice(-6)}`

      try {
        sessionStorage.setItem(
          'lastOrder',
          JSON.stringify({
            orderNumber,
            trackingNumber,
            paymentReference: order.paymentReference || '',
            customerName: order.customerName,
            customerEmail: order.customerEmail,
            customerPhone: order.customerPhone,
            items: order.items.map((item) => ({
              name: item.name,
              quantity: item.quantity,
              price: item.price,
            })),
            shippingAddress: order.shippingAddress,
            recipientName: order.recipientName || null,
            recipientPhone: order.recipientPhone || null,
            giftNote: order.giftNote || null,
            deliveryZoneName: order.deliveryZoneName || null,
            deliveryOption: order.deliveryOption || null,
            deliveryOptionLabel: order.deliveryOptionLabel || null,
            deliveryEtaLabel: order.deliveryEtaLabel || null,
            deliveryArea: order.deliveryArea || order.shippingAddress?.area || order.shippingAddress?.city || null,
            deliveryLandmark: order.deliveryLandmark || order.shippingAddress?.landmark || null,
            subtotal: order.subtotal,
            shippingCost: order.shippingCost,
            discountTotal: Number(order.discountTotal) || 0,
            tax: order.tax,
            total: order.total,
          })
        )
      } catch {
        // Confirmation page still renders the core details from URL params.
      }

      const params = new URLSearchParams({
        ref: orderNumber,
        tracking: trackingNumber,
        payment_ref: order.paymentReference || reference || '',
        amount: formatNaira(order.total),
        email: order.customerEmail,
        newsletter,
      })

      clearCart()
      resetCheckout()
      window.location.replace(`/order-confirmation?${params.toString()}`)
    }

    const verify = async () => {
      for (let attempt = 0; attempt < 14; attempt++) {
        try {
          const response = await fetch('/api/bachs/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(checkoutId ? { checkoutId } : { reference }),
          })

          const result = await response.json().catch(() => ({} as any))

          if (response.ok && result?.success && result?.order) {
            if (cancelled) return
            redirectToConfirmation(result.order as VerifiedOrder)
            return
          }

          if (response.status === 409) {
            // Payment is still settling or the webhook has not landed yet.
            setMessage('Payment is still being confirmed. This usually takes a few seconds…')
          } else if (response.status === 404) {
            if (cancelled) return
            setStatus('error')
            setMessage(
              result?.error ||
                'We could not find an order for this payment reference. If you were charged, please contact support.'
            )
            return
          } else if (response.status === 422) {
            if (cancelled) return
            setStatus('error')
            setMessage(
              result?.error ||
                'The payment amount does not match this order. Please contact support before retrying.'
            )
            return
          } else if (response.status < 500) {
            if (cancelled) return
            setStatus('error')
            setMessage(
              result?.error || 'We could not confirm this payment. If you were charged, please contact support.'
            )
            return
          }
        } catch (error) {
          console.error('Payment confirmation attempt failed:', error)
        }

        await new Promise((resolve) => setTimeout(resolve, 1500 + attempt * 250))
      }

      if (!cancelled) {
        setStatus('error')
        setMessage(
          `Your payment is still being confirmed. Check your email for the order confirmation, or contact support with your payment reference${
            reference ? `: ${reference}` : '.'
          }`
        )
      }
    }

    verify()

    return () => {
      cancelled = true
    }
  }, [checkoutId, reference, newsletter, clearCart, resetCheckout])

  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-paper px-4 pt-28 pb-16">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md rounded-3xl border border-gold/30 bg-chrome p-8 text-center"
      >
        {status === 'checking' ? (
          <>
            <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-gold/10">
              <Lock size={22} className="text-gold-ink" />
            </div>
            <h1 className="mb-3 font-serif text-2xl text-ink">Confirming payment</h1>
            <div className="mx-auto mb-4 h-6 w-6 animate-spin rounded-full border-2 border-ink border-t-transparent" />
            <p className="text-sm text-ink/70">{message}</p>
          </>
        ) : (
          <>
            <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-danger/10">
              <AlertCircle size={22} className="text-danger" />
            </div>
            <h1 className="mb-3 font-serif text-2xl text-ink">Payment not confirmed</h1>
            <p className="mb-6 text-sm text-ink/70">{message}</p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Link
                href="/contact"
                className="flex-1 rounded-xl border border-ink px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-ink transition-colors hover:bg-gold hover:text-black-dark"
              >
                Contact support
              </Link>
              <Link
                href="/checkout"
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-ink px-4 py-3 text-xs font-medium uppercase tracking-wider text-on-ink transition-colors hover:bg-gold hover:text-black-dark"
              >
                Back to checkout <ArrowRight size={14} />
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
        <div className="flex min-h-[70vh] items-center justify-center bg-paper pt-28 pb-16">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-ink border-t-transparent" />
        </div>
      }
    >
      <CompleteContent />
    </Suspense>
  )
}
