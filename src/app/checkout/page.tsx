'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CreditCard,
  Gift,
  Lock,
  MapPin,
  Package,
  ShieldCheck,
  ShoppingBag,
  Truck,
  User,
  WifiOff,
} from 'lucide-react'
import { useCartStore } from '@/store/newCartStore'
import { useCheckoutStore, type ContactData, type ShippingData } from '@/store/checkoutStore'
import { openBachsCheckout } from '@/lib/bachsClient'
import { getServerSession } from '@/lib/customerAuth'
import { formatNaira, type OrderTotals } from '@/lib/pricing'
import {
  NIGERIAN_STATES,
  normalizeState,
  type DeliveryOptionCode,
} from '@/lib/delivery'
import { MAX_GIFT_NOTE_LENGTH } from '@/lib/checkoutRules'

const CUSTOMER_INFO_KEY = 'amapels_checkout_info_v2'

const STEPS = [
  { id: 1, title: 'Contact', short: 'Contact', icon: User },
  { id: 2, title: 'Delivery address', short: 'Address', icon: MapPin },
  { id: 3, title: 'Delivery option', short: 'Delivery', icon: Truck },
  { id: 4, title: 'Review & pay', short: 'Review', icon: CreditCard },
] as const

interface QuoteItem {
  productId: string
  name: string
  price: number
  quantity: number
  image: string
}

interface QuoteOption {
  code: DeliveryOptionCode
  label: string
  fee: number
  etaMinDays: number
  etaMaxDays: number
  etaLabel: string
  totals: OrderTotals
}

interface QuoteResponse {
  items: QuoteItem[]
  pricing: OrderTotals
  state: string
  zone: { id: string; name: string }
  options: QuoteOption[]
}

interface SavedInfo {
  contact?: Partial<ContactData>
  shippingData?: Partial<ShippingData>
}

const inputClass = (hasError?: boolean) =>
  `w-full rounded-xl border bg-paper px-3.5 py-3 text-base text-ink outline-none transition-colors placeholder:text-ink/35 focus:border-gold focus:ring-2 focus:ring-gold/25 ${
    hasError ? 'border-danger' : 'border-ink/15'
  }`

function Field({
  label,
  error,
  hint,
  optional,
  children,
}: {
  label: string
  error?: string
  hint?: string
  optional?: boolean
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-baseline justify-between gap-2 text-[13px] font-medium text-ink">
        <span>
          {label}
          {optional && <span className="ml-1 font-normal text-ink/45">(optional)</span>}
        </span>
        {hint && <span className="text-[11px] font-normal text-ink/50">{hint}</span>}
      </span>
      {children}
      {error && (
        <span className="mt-1.5 flex items-start gap-1.5 text-xs text-danger">
          <AlertCircle size={13} className="mt-0.5 flex-shrink-0" />
          {error}
        </span>
      )}
    </label>
  )
}

function SummaryCard({
  quote,
  selectedOption,
  cartItems,
  loading,
  hideTitle,
}: {
  quote: QuoteResponse | null
  selectedOption: QuoteOption | null
  cartItems: Array<{ id: string; name: string; price: string; quantity: number; image: string }>
  loading: boolean
  hideTitle?: boolean
}) {
  const lines: Array<{ key: string; name: string; quantity: number; price: number; image: string }> =
    quote?.items?.length
      ? quote.items.map((item) => ({
          key: item.productId,
          name: item.name,
          quantity: item.quantity,
          price: item.price,
          image: item.image,
        }))
      : cartItems.map((item) => ({
          key: item.id,
          name: item.name,
          quantity: item.quantity,
          price: Number(String(item.price).replace(/[^0-9.]/g, '')) || 0,
          image: item.image,
        }))
  const count = lines.reduce((sum, line) => sum + line.quantity, 0)
  const totals = selectedOption?.totals || null

  return (
    <div>
      {!hideTitle && (
        <div className="mb-5 flex items-center justify-between">
          <h2 className="font-serif text-xl text-ink">Order Summary</h2>
          <span className="text-xs text-ink/55">
            {count} {count === 1 ? 'item' : 'items'}
          </span>
        </div>
      )}

      <ul className="max-h-72 space-y-3 overflow-y-auto pr-1">
        {lines.map((line) => (
          <li key={line.key} className="flex items-center gap-3">
            <div className="relative h-14 w-14 flex-shrink-0 overflow-hidden rounded-lg border border-gold/20 bg-surface-2">
              {line.image ? (
                <Image
                  src={line.image}
                  alt={line.name}
                  width={56}
                  height={56}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-ink/35">
                  <ShoppingBag size={20} strokeWidth={1.5} />
                </span>
              )}
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-ink px-1 text-[10px] font-medium text-on-ink">
                {line.quantity}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{line.name}</p>
              <p className="text-xs text-ink/55">
                {formatNaira(line.price)} × {line.quantity}
              </p>
            </div>
            <span className="text-sm tabular-nums text-ink">
              {formatNaira(line.price * line.quantity)}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-5 space-y-2.5 border-t border-ink/10 pt-5 text-sm">
        {totals ? (
          <>
            <div className="flex justify-between text-ink/65">
              <span>Subtotal</span>
              <span className="tabular-nums text-ink">{formatNaira(totals.subtotal)}</span>
            </div>
            {totals.discount > 0 && (
              <div className="flex justify-between text-ink/65">
                <span>Discount</span>
                <span className="tabular-nums text-success">−{formatNaira(totals.discount)}</span>
              </div>
            )}
            <div className="flex justify-between gap-3 text-ink/65">
              <span>
                Delivery
                {selectedOption && (
                  <span className="block text-[11px] text-ink/45">
                    {selectedOption.label} · {selectedOption.etaLabel}
                  </span>
                )}
              </span>
              <span className="tabular-nums text-ink">{formatNaira(totals.shipping)}</span>
            </div>
            <div className="flex justify-between text-ink/65">
              <span>VAT (7.5%)</span>
              <span className="tabular-nums text-ink">{formatNaira(totals.tax)}</span>
            </div>
            <div className="mt-2 flex items-baseline justify-between border-t border-ink/10 pt-4">
              <span className="font-medium text-ink">Total</span>
              <span className="font-serif text-2xl tabular-nums text-ink">
                {formatNaira(totals.total)}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="flex justify-between text-ink/65">
              <span>Items</span>
              <span className="tabular-nums text-ink">
                {formatNaira(quote?.pricing.subtotal || lines.reduce((s, l) => s + l.price * l.quantity, 0))}
              </span>
            </div>
            <div className="flex justify-between gap-3 text-ink/65">
              <span>Delivery &amp; VAT</span>
              <span className="text-right text-xs text-ink/55">
                {loading ? 'Calculating…' : 'Enter your state at checkout'}
              </span>
            </div>
            <div className="mt-2 flex items-baseline justify-between border-t border-ink/10 pt-4">
              <span className="font-medium text-ink">Total</span>
              <span className="text-right text-sm text-ink/55">Shown before you pay</span>
            </div>
          </>
        )}
      </div>

      <p className="mt-5 flex items-start gap-2 text-[11px] leading-relaxed text-ink/50">
        <ShieldCheck size={14} className="mt-0.5 flex-shrink-0 text-gold-ink" />
        Every price and delivery fee is recalculated securely on our server before payment.
      </p>
    </div>
  )
}

function ReviewBlock({
  title,
  onEdit,
  children,
}: {
  title: string
  onEdit: () => void
  children: React.ReactNode
}) {
  return (
    <section className="rounded-2xl border border-ink/10 bg-paper/60 p-4 sm:p-5">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink/55">{title}</h3>
        <button
          type="button"
          onClick={onEdit}
          className="text-xs font-medium text-gold-ink underline-offset-4 hover:underline"
        >
          Edit
        </button>
      </div>
      <div className="text-sm leading-relaxed text-ink">{children}</div>
    </section>
  )
}

export default function CheckoutPage() {
  const router = useRouter()
  const [mounted, setMounted] = useState(false)
  const [isOnline, setIsOnline] = useState(true)
  const [quote, setQuote] = useState<QuoteResponse | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const [quoteErrorCode, setQuoteErrorCode] = useState<string | null>(null)
  const [quoteVersion, setQuoteVersion] = useState(0)
  const [paymentError, setPaymentError] = useState<string | null>(null)
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null)
  const [paymentProcessing, setPaymentProcessing] = useState(false)
  const [marketingOptIn, setMarketingOptIn] = useState(false)
  const completionHandledRef = useRef(false)
  const orderCompletedRef = useRef(false)

  const { items, clearCart, syncPrices, isLoaded } = useCartStore()
  const {
    currentStep,
    contact,
    shippingData,
    recipient,
    deliveryOption,
    loading,
    errors,
    setStep,
    nextStep,
    updateContact,
    updateShipping,
    updateRecipient,
    setDeliveryOption,
    setLoading,
    setFieldError,
    clearFieldError,
    resetCheckout,
    ensureCheckoutToken,
    validateContact,
    validateAddress,
    validateRecipient,
    validateOption,
  } = useCheckoutStore()

  const canonicalState = normalizeState(shippingData.state)
  const itemsKey = items.map((item) => `${item.id}:${item.quantity}`).join('|')

  // -------------------------------------------------------------------------
  // Mount, connectivity, prefill
  // -------------------------------------------------------------------------
  useEffect(() => {
    setMounted(true)
    const online = () => setIsOnline(true)
    const offline = () => setIsOnline(false)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    setIsOnline(navigator.onLine)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
    }
  }, [])

  useEffect(() => {
    if (!mounted) return
    try {
      useCheckoutStore.getState().ensureCheckoutToken()
    } catch {
      // Token is created again at payment time.
    }
    try {
      const raw = localStorage.getItem(CUSTOMER_INFO_KEY)
      if (!raw) return
      const saved = JSON.parse(raw) as SavedInfo
      const state = useCheckoutStore.getState()
      const contactPatch: Partial<ContactData> = {}
      for (const key of ['name', 'email', 'phone'] as const) {
        const value = saved.contact?.[key]
        if (typeof value === 'string' && value && !state.contact[key]) contactPatch[key] = value
      }
      if (Object.keys(contactPatch).length > 0) updateContact(contactPatch)

      const shippingPatch: Partial<ShippingData> = {}
      for (const key of ['street', 'area', 'landmark', 'postalCode', 'country'] as const) {
        const value = saved.shippingData?.[key]
        if (typeof value === 'string' && value && !state.shippingData[key]) shippingPatch[key] = value
      }
      if (saved.shippingData?.state && !state.shippingData.state) {
        shippingPatch.state = normalizeState(saved.shippingData.state) || saved.shippingData.state
      }
      if (Object.keys(shippingPatch).length > 0) updateShipping(shippingPatch)
    } catch {
      // Ignore corrupt saved details.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted])

  useEffect(() => {
    if (!mounted) return
    let cancelled = false
    getServerSession()
      .then((session) => {
        if (cancelled || !session) return
        const state = useCheckoutStore.getState()
        const patch: Partial<ContactData> = {}
        if (!state.contact.email) patch.email = session.email
        if (!state.contact.name) patch.name = session.name
        if (Object.keys(patch).length > 0) updateContact(patch)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [mounted, updateContact])

  useEffect(() => {
    if (mounted && isLoaded && items.length === 0 && !orderCompletedRef.current) {
      router.push('/cart')
    }
  }, [mounted, isLoaded, items.length, router])

  useEffect(() => {
    if (!mounted) return
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [currentStep, mounted])

  // -------------------------------------------------------------------------
  // Server quote (items + state -> delivery fee, ETA and totals)
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (!mounted || !isLoaded) return
    if (!canonicalState || items.length === 0) {
      setQuote(null)
      setQuoteLoading(false)
      setQuoteError(null)
      setQuoteErrorCode(null)
      return
    }

    const controller = new AbortController()
    setQuoteLoading(true)
    setQuoteError(null)
    setQuoteErrorCode(null)

    const timer = setTimeout(async () => {
      try {
        const currentItems = useCartStore.getState().items
        const response = await fetch('/api/checkout/quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            state: canonicalState,
            items: currentItems.map((item) => ({ productId: item.id, quantity: item.quantity })),
          }),
        })
        const result = await response.json().catch(() => ({} as any))
        if (controller.signal.aborted) return

        if (response.ok && Array.isArray(result?.options) && Array.isArray(result?.items)) {
          setQuote(result as QuoteResponse)
          setQuoteError(null)
          setQuoteErrorCode(null)
          syncPrices(
            Object.fromEntries(
              (result.items as QuoteItem[]).map((item) => [item.productId, Number(item.price)])
            )
          )
          const store = useCheckoutStore.getState()
          if (!result.options.some((option: QuoteOption) => option.code === store.deliveryOption)) {
            store.setDeliveryOption((result.options[0]?.code as DeliveryOptionCode) || null)
          }
        } else {
          setQuote(null)
          setQuoteError(
            typeof result?.error === 'string'
              ? result.error
              : 'We could not calculate delivery for this address. Please try again.'
          )
          setQuoteErrorCode(typeof result?.code === 'string' ? result.code : null)
        }
      } catch (error) {
        if (controller.signal.aborted) return
        console.error('Delivery quote failed:', error)
        setQuote(null)
        setQuoteError('We could not calculate delivery right now. Please check your connection and try again.')
        setQuoteErrorCode('NETWORK')
      } finally {
        if (!controller.signal.aborted) setQuoteLoading(false)
      }
    }, 300)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, isLoaded, canonicalState, itemsKey, quoteVersion])

  const effectiveQuote = quote && canonicalState && quote.state === canonicalState ? quote : null

  useEffect(() => {
    if (!effectiveQuote) return
    if (!effectiveQuote.options.some((option) => option.code === deliveryOption)) {
      setDeliveryOption(effectiveQuote.options[0]?.code || null)
    }
  }, [effectiveQuote, deliveryOption, setDeliveryOption])

  const selectedOption = useMemo(() => {
    if (!effectiveQuote) return null
    return (
      effectiveQuote.options.find((option) => option.code === deliveryOption) ||
      effectiveQuote.options.find((option) => option.code === 'standard') ||
      effectiveQuote.options[0] ||
      null
    )
  }, [effectiveQuote, deliveryOption])

  // -------------------------------------------------------------------------
  // Navigation
  // -------------------------------------------------------------------------
  const goNext = useCallback(() => {
    if (currentStep === 1) {
      if (validateContact()) nextStep()
      return
    }
    if (currentStep === 2) {
      if (validateAddress()) nextStep()
      return
    }
    if (currentStep === 3) {
      const optionOk = validateOption()
      const recipientOk = recipient.isGift ? validateRecipient() : true
      if (optionOk && recipientOk) nextStep()
    }
  }, [currentStep, nextStep, recipient.isGift, validateAddress, validateContact, validateOption, validateRecipient])

  // -------------------------------------------------------------------------
  // Payment
  // -------------------------------------------------------------------------
  const confirmOrder = useCallback(async (checkoutId: string) => {
    let lastError: Error | null = null

    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        const response = await fetch('/api/bachs/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ checkoutId }),
        })
        const result = await response.json().catch(() => ({} as any))

        if (response.ok && result?.success && result?.order) return result.order
        if (response.status === 409) {
          await new Promise((resolve) => setTimeout(resolve, 1200 + attempt * 400))
          continue
        }
        throw new Error(result?.error || `Payment verification failed (${response.status})`)
      } catch (error) {
        lastError = error instanceof Error ? error : new Error('Payment verification failed')
        await new Promise((resolve) => setTimeout(resolve, 1500))
      }
    }

    throw lastError || new Error('Your payment is still being confirmed. Please check your email shortly.')
  }, [])

  const redirectToConfirmation = useCallback(
    (order: any) => {
      orderCompletedRef.current = true
      const store = useCheckoutStore.getState()
      const orderNumber = order?.orderNumber || ''
      const trackingNumber =
        order?.trackingNumber ||
        `TRK-${String(orderNumber).replace(/[^a-zA-Z0-9]/g, '').toUpperCase()}-${Date.now().toString().slice(-6)}`

      const params = new URLSearchParams({
        ref: orderNumber,
        tracking: trackingNumber,
        payment_ref: order?.paymentReference || '',
        amount: formatNaira(Number(order?.total ?? selectedOption?.totals.total ?? 0)),
        email: order?.customerEmail || store.contact.email.trim(),
        newsletter: marketingOptIn ? '1' : '0',
      })

      try {
        sessionStorage.setItem(
          'lastOrder',
          JSON.stringify({
            orderNumber,
            trackingNumber,
            paymentReference: order?.paymentReference || '',
            customerName: order?.customerName || store.contact.name.trim(),
            customerEmail: order?.customerEmail || store.contact.email.trim(),
            customerPhone: order?.customerPhone || store.contact.phone.trim(),
            items: (order?.items || []).map((item: any) => ({
              name: item.name,
              quantity: item.quantity,
              price: item.price,
            })),
            shippingAddress: order?.shippingAddress || {
              street: store.shippingData.street.trim(),
              area: store.shippingData.area.trim(),
              city: store.shippingData.area.trim(),
              landmark: store.shippingData.landmark.trim(),
              state: store.shippingData.state,
              postalCode: store.shippingData.postalCode.trim(),
              country: store.shippingData.country || 'Nigeria',
            },
            recipientName: order?.recipientName || null,
            recipientPhone: order?.recipientPhone || null,
            giftNote: order?.giftNote || null,
            deliveryZoneName: order?.deliveryZoneName || null,
            deliveryOption: order?.deliveryOption || null,
            deliveryOptionLabel: order?.deliveryOptionLabel || null,
            deliveryEtaLabel: order?.deliveryEtaLabel || null,
            deliveryArea: order?.deliveryArea || store.shippingData.area.trim(),
            deliveryLandmark: order?.deliveryLandmark || store.shippingData.landmark.trim() || null,
            subtotal: order?.subtotal ?? 0,
            shippingCost: order?.shippingCost ?? 0,
            discountTotal: order?.discountTotal ?? 0,
            tax: order?.tax ?? 0,
            total: order?.total ?? 0,
          })
        )
      } catch {
        // Confirmation page can still render from URL params.
      }

      try {
        localStorage.setItem(
          CUSTOMER_INFO_KEY,
          JSON.stringify({
            contact: {
              name: store.contact.name.trim(),
              email: store.contact.email.trim(),
              phone: store.contact.phone.trim(),
            },
            shippingData: {
              street: store.shippingData.street.trim(),
              area: store.shippingData.area.trim(),
              state: store.shippingData.state,
              landmark: store.shippingData.landmark.trim(),
              postalCode: store.shippingData.postalCode.trim(),
              country: store.shippingData.country || 'Nigeria',
            },
          })
        )
      } catch {
        // Ignore storage errors.
      }

      clearCart()
      store.resetCheckout()
      window.location.href = `/order-confirmation?${params.toString()}`
    },
    [clearCart, marketingOptIn, selectedOption]
  )

  const handleBachsPayment = useCallback(async () => {
    if (paymentProcessing || loading) return
    setPaymentError(null)
    setPaymentNotice(null)

    if (!isOnline) {
      setPaymentError('No internet connection. Please check your network and try again.')
      return
    }
    if (items.length === 0) {
      setPaymentError('Your bag is empty.')
      return
    }
    if (!canonicalState) {
      setPaymentError('Please choose a valid delivery state.')
      setStep(2)
      return
    }
    if (!selectedOption || !effectiveQuote) {
      setPaymentError('Your delivery quote is not ready yet. Please wait or refresh it before paying.')
      return
    }
    if (recipient.isGift) {
      const recipientOk = validateRecipient()
      if (!recipientOk) {
        setPaymentError("Please complete the recipient's name and phone number.")
        setStep(3)
        return
      }
    }

    let keepProcessing = false
    setPaymentProcessing(true)
    setLoading(true)

    const stopWithError = (message: string) => {
      keepProcessing = false
      setLoading(false)
      setPaymentProcessing(false)
      setPaymentNotice(null)
      setPaymentError(message)
    }

    try {
      const checkoutToken = ensureCheckoutToken()
      const response = await fetch('/api/bachs/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: {
            name: contact.name.trim(),
            email: contact.email.trim(),
            phone: contact.phone.trim(),
          },
          shippingAddress: {
            street: shippingData.street.trim(),
            area: shippingData.area.trim(),
            city: shippingData.area.trim(),
            state: canonicalState,
            landmark: shippingData.landmark.trim(),
            postalCode: shippingData.postalCode.trim(),
            country: shippingData.country.trim() || 'Nigeria',
          },
          recipient: recipient.isGift
            ? { name: recipient.name.trim(), phone: recipient.phone.trim() }
            : null,
          isGift: recipient.isGift,
          giftNote: recipient.isGift ? recipient.giftNote.trim() : '',
          items: items.map((item) => ({ productId: item.id, quantity: item.quantity })),
          deliveryOption: selectedOption.code,
          marketingOptIn,
          expectedTotal: selectedOption.totals.total,
          checkoutToken,
        }),
      })

      const result = await response.json().catch(() => ({} as any))

      if (!response.ok) {
        if (result?.code === 'PRICE_CHANGED') {
          if (Array.isArray(result.items)) {
            syncPrices(
              Object.fromEntries(
                (result.items as Array<{ productId: string; price: number }>).map((item) => [
                  item.productId,
                  Number(item.price),
                ])
              )
            )
          }
          if (result.quote?.state && Array.isArray(result.quote.options)) {
            setQuote(result.quote as QuoteResponse)
            const nextOption =
              result.selectedOption === 'express' || result.selectedOption === 'standard'
                ? result.selectedOption
                : 'standard'
            if (result.quote.options.some((option: QuoteOption) => option.code === nextOption)) {
              setDeliveryOption(nextOption)
            }
          }
          setPaymentError(
            'Your order total was updated. Please review the new total below, then pay again.'
          )
          return
        }
        if (response.status === 422 && result?.code === 'NO_DELIVERY_ZONE') {
          setQuote(null)
          setQuoteError(result?.error || 'We do not deliver to this state yet.')
          setQuoteErrorCode('NO_DELIVERY_ZONE')
          setStep(3)
          return
        }
        if (
          result?.code === 'OPTION_UNAVAILABLE' ||
          result?.code === 'ITEM_UNAVAILABLE' ||
          result?.code === 'INSUFFICIENT_STOCK' ||
          result?.code === 'INVALID_PRICE'
        ) {
          setQuoteVersion((version) => version + 1)
        }
        setPaymentError(
          result?.error || 'We could not start the payment. Please check your details and try again.'
        )
        return
      }

      completionHandledRef.current = false
      keepProcessing = true

      await openBachsCheckout(result.checkoutUrl, (event) => {
        if (event.type === 'checkout.completed') {
          if (completionHandledRef.current) return
          completionHandledRef.current = true
          setPaymentError(null)
          setPaymentNotice('Payment received. Confirming your order — please keep this page open…')

          confirmOrder(result.checkoutId)
            .then((order) => redirectToConfirmation(order))
            .catch((error) => {
              console.error('Order confirmation failed:', error)
              stopWithError(
                `Payment received, but we could not confirm the order automatically. Reference: ${result.reference}. Please contact support if you do not receive an email.`
              )
            })
          return
        }

        if (event.type === 'checkout.failed') {
          stopWithError('Payment failed. No order was placed. Please try another payment method.')
          return
        }
        if (event.type === 'checkout.expired') {
          stopWithError('The payment window expired. No order was placed. Please try again.')
          return
        }
        if (event.type === 'checkout.error') {
          console.error('Bachs checkout error:', event.data)
          stopWithError('The payment window could not start. No order was placed. Please try again.')
          return
        }
        if (event.type === 'checkout.closed' && !completionHandledRef.current) {
          stopWithError('Payment was cancelled. No order was placed. You can try again whenever you are ready.')
        }
      })
    } catch (error) {
      console.error('Payment start failed:', error)
      if (keepProcessing) keepProcessing = false
      setPaymentNotice(null)
      setPaymentError(
        error instanceof Error && error.message
          ? error.message
          : 'Payment could not be started. Please try again or contact support.'
      )
    } finally {
      if (!keepProcessing) {
        setLoading(false)
        setPaymentProcessing(false)
      }
    }
  }, [
    canonicalState,
    confirmOrder,
    contact,
    effectiveQuote,
    ensureCheckoutToken,
    isOnline,
    items,
    loading,
    marketingOptIn,
    paymentProcessing,
    recipient,
    redirectToConfirmation,
    selectedOption,
    setDeliveryOption,
    setLoading,
    setStep,
    shippingData,
    syncPrices,
    validateRecipient,
  ])

  const handleFormSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (paymentProcessing || loading) return
    if (currentStep < 4) {
      goNext()
    } else {
      void handleBachsPayment()
    }
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  if (!mounted || !isLoaded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper pt-24 pb-16">
        <div className="text-center">
          <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-ink border-t-transparent" />
          <p className="text-sm text-ink/65">Loading checkout…</p>
        </div>
      </div>
    )
  }

  if (items.length === 0) {
    return orderCompletedRef.current ? null : (
      <div className="flex min-h-screen items-center justify-center bg-paper px-4 pt-24 pb-16">
        <div className="max-w-sm text-center">
          <ShoppingBag size={28} className="mx-auto mb-4 text-ink/35" strokeWidth={1.5} />
          <h1 className="mb-2 font-serif text-2xl text-ink">Your bag is empty</h1>
          <p className="mb-6 text-sm text-ink/60">Add a piece you love, then return here to check out.</p>
          <Link
            href="/shop"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-ink px-6 py-3.5 text-[11px] font-medium uppercase tracking-[0.2em] text-on-ink transition-colors hover:bg-gold hover:text-black-dark"
          >
            Explore the collection <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    )
  }

  const stepMeta = STEPS.find((step) => step.id === currentStep) || STEPS[0]
  const StepIcon = stepMeta.icon
  const changeAddress = () => {
    setQuote(null)
    setQuoteError(null)
    setQuoteErrorCode(null)
    setStep(2)
  }
  const retryQuote = () => {
    setQuoteError(null)
    setQuoteErrorCode(null)
    setQuoteVersion((version) => version + 1)
  }
  const quoteUnavailable = !effectiveQuote && !quoteLoading

  return (
    <div className="min-h-screen bg-paper pt-20 pb-16 sm:pt-24 md:pt-28">
      <div className="section-shell">
        <div className="mx-auto max-w-6xl">
          <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="mb-2 flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.24em] text-gold-ink">
                <Lock size={11} /> Secure Checkout
              </p>
              <h1 className="font-serif text-3xl font-light text-ink sm:text-4xl">Complete your order</h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink/60">
                Choose how you would like your pieces delivered. Delivery is priced by state and confirmed on our server before you pay.
              </p>
            </div>
            <Link
              href="/cart"
              className="inline-flex items-center gap-2 self-start text-xs font-medium text-ink/60 transition-colors hover:text-ink sm:self-auto"
            >
              <ArrowLeft size={13} /> Back to bag
            </Link>
          </div>

          {!isOnline && (
            <div className="mb-5 flex items-center gap-2 rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger">
              <WifiOff size={15} className="flex-shrink-0" />
              You appear to be offline. Reconnect to calculate delivery and pay.
            </div>
          )}

          {/* Progress — desktop */}
          <ol className="mb-7 hidden items-center gap-2 md:flex" aria-label="Checkout progress">
            {STEPS.map((step, index) => {
              const Icon = step.icon
              const active = step.id === currentStep
              const complete = step.id < currentStep
              const clickable = step.id < currentStep && !paymentProcessing
              return (
                <li key={step.id} className="flex flex-1 items-center gap-2 last:flex-none">
                  <button
                    type="button"
                    disabled={!clickable}
                    onClick={() => clickable && setStep(step.id)}
                    aria-current={active ? 'step' : undefined}
                    className={`flex items-center gap-2.5 rounded-full border px-3.5 py-2 text-left transition-all ${
                      active
                        ? 'border-gold bg-gold/10 text-ink'
                        : complete
                          ? 'border-gold/35 bg-chrome text-ink hover:border-gold'
                          : 'border-ink/10 bg-chrome/50 text-ink/45'
                    } ${clickable ? 'cursor-pointer' : 'cursor-default'}`}
                  >
                    <span
                      className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-medium ${
                        active
                          ? 'bg-ink text-on-ink'
                          : complete
                            ? 'bg-gold text-black-dark'
                            : 'bg-ink/8 text-ink/45'
                      }`}
                    >
                      {complete ? <Check size={13} strokeWidth={2.2} /> : <Icon size={13} />}
                    </span>
                    <span className="whitespace-nowrap">
                      <span className="block text-[9px] uppercase tracking-[0.18em] text-ink/45">
                        Step {index + 1}
                      </span>
                      <span className="block text-xs font-medium">{step.title}</span>
                    </span>
                  </button>
                  {index < STEPS.length - 1 && (
                    <span className={`h-px flex-1 ${complete ? 'bg-gold/60' : 'bg-ink/10'}`} />
                  )}
                </li>
              )
            })}
          </ol>

          {/* Progress — mobile */}
          <ol className="mb-6 grid grid-cols-4 gap-1.5 md:hidden" aria-label="Checkout progress">
            {STEPS.map((step) => {
              const active = step.id === currentStep
              const complete = step.id < currentStep
              return (
                <li key={step.id}>
                  <button
                    type="button"
                    disabled={!complete || paymentProcessing}
                    onClick={() => complete && setStep(step.id)}
                    aria-current={active ? 'step' : undefined}
                    className={`w-full rounded-xl border px-1.5 py-2 text-center transition-colors ${
                      active
                        ? 'border-gold bg-gold/10 text-ink'
                        : complete
                          ? 'border-gold/30 bg-chrome text-ink'
                          : 'border-ink/10 bg-chrome/50 text-ink/45'
                    }`}
                  >
                    <span
                      className={`mx-auto mb-1 flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-medium ${
                        active
                          ? 'bg-ink text-on-ink'
                          : complete
                            ? 'bg-gold text-black-dark'
                            : 'bg-ink/8 text-ink/45'
                      }`}
                    >
                      {complete ? <Check size={12} strokeWidth={2.2} /> : step.id}
                    </span>
                    <span className="block truncate text-[10px] font-medium">{step.short}</span>
                  </button>
                </li>
              )
            })}
          </ol>

          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8">
            <form
              onSubmit={handleFormSubmit}
              noValidate
              className="min-w-0 rounded-3xl border border-gold/25 bg-chrome p-5 shadow-[0_18px_50px_-30px_rgba(26,23,20,0.35)] sm:p-7 md:p-8"
            >
              <div className="mb-6 flex items-start gap-3 border-b border-ink/8 pb-5">
                <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-gold/15 text-gold-ink">
                  <StepIcon size={18} strokeWidth={1.6} />
                </span>
                <div>
                  <p className="text-[10px] font-medium uppercase tracking-[0.22em] text-gold-ink">
                    Step {currentStep} of {STEPS.length}
                  </p>
                  <h2 className="font-serif text-2xl text-ink">{stepMeta.title}</h2>
                </div>
              </div>

              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={currentStep}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                >
                  {/* ---------------------------------------------------- STEP 1 */}
                  {currentStep === 1 && (
                    <div>
                      <p className="mb-5 text-sm leading-relaxed text-ink/60">
                        We&apos;ll use these details for your order confirmation and delivery updates. You can check out as a guest.
                      </p>
                      <div className="space-y-4">
                        <Field label="Full name" error={errors.name}>
                          <input
                            type="text"
                            autoComplete="name"
                            value={contact.name}
                            onChange={(event) => updateContact({ name: event.target.value })}
                            placeholder="e.g. Adaeze Okafor"
                            maxLength={120}
                            className={inputClass(Boolean(errors.name))}
                          />
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field label="Email address" error={errors.email}>
                            <input
                              type="email"
                              inputMode="email"
                              autoComplete="email"
                              value={contact.email}
                              onChange={(event) => updateContact({ email: event.target.value })}
                              placeholder="you@example.com"
                              maxLength={254}
                              className={inputClass(Boolean(errors.email))}
                            />
                          </Field>
                          <Field label="Phone number" error={errors.phone}>
                            <input
                              type="tel"
                              inputMode="tel"
                              autoComplete="tel"
                              value={contact.phone}
                              onChange={(event) => updateContact({ phone: event.target.value })}
                              placeholder="0803 123 4567"
                              maxLength={20}
                              className={inputClass(Boolean(errors.phone))}
                            />
                          </Field>
                        </div>
                        <div className="flex items-start gap-2.5 rounded-xl border border-gold/20 bg-gold/5 px-4 py-3 text-xs leading-relaxed text-ink/65">
                          <MailIcon />
                          <span>Your receipt and tracking details will be sent to this email address.</span>
                        </div>
                      </div>
                      <div className="mt-8 flex justify-end">
                        <button
                          type="submit"
                          className="inline-flex items-center justify-center gap-2 rounded-xl bg-ink px-6 py-3.5 text-[11px] font-medium uppercase tracking-[0.2em] text-on-ink transition-colors hover:bg-gold hover:text-black-dark"
                        >
                          Continue to address <ArrowRight size={14} />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ---------------------------------------------------- STEP 2 */}
                  {currentStep === 2 && (
                    <div>
                      <p className="mb-5 text-sm leading-relaxed text-ink/60">
                        Where should we deliver your order? Delivery fees and timelines depend on your state.
                      </p>
                      <div className="space-y-4">
                        <Field label="Street address" error={errors.street} hint="House number & street">
                          <input
                            type="text"
                            autoComplete="address-line1"
                            value={shippingData.street}
                            onChange={(event) => updateShipping({ street: event.target.value })}
                            placeholder="12B Ademola Adetokunbo Crescent"
                            maxLength={200}
                            className={inputClass(Boolean(errors.street))}
                          />
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field label="Area / locality" error={errors.area}>
                            <input
                              type="text"
                              autoComplete="address-line2"
                              value={shippingData.area}
                              onChange={(event) => updateShipping({ area: event.target.value })}
                              placeholder="Wuse II"
                              maxLength={120}
                              className={inputClass(Boolean(errors.area))}
                            />
                          </Field>
                          <Field label="State" error={errors.state}>
                            <select
                              autoComplete="address-level1"
                              value={shippingData.state}
                              onChange={(event) => updateShipping({ state: event.target.value })}
                              className={`${inputClass(Boolean(errors.state))} appearance-none`}
                            >
                              <option value="">Select your state</option>
                              {NIGERIAN_STATES.map((state) => (
                                <option key={state} value={state}>
                                  {state}
                                </option>
                              ))}
                            </select>
                          </Field>
                        </div>
                        <Field
                          label="Landmark"
                          optional
                          error={errors.landmark}
                          hint="Helps our courier find you"
                        >
                          <input
                            type="text"
                            value={shippingData.landmark}
                            onChange={(event) => updateShipping({ landmark: event.target.value })}
                            placeholder="Near Silverbird Cinema, opposite the pharmacy"
                            maxLength={200}
                            className={inputClass(Boolean(errors.landmark))}
                          />
                        </Field>
                        <Field label="Postal code" optional error={errors.postalCode}>
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="postal-code"
                            value={shippingData.postalCode}
                            onChange={(event) => updateShipping({ postalCode: event.target.value })}
                            placeholder="900211"
                            maxLength={20}
                            className={inputClass(Boolean(errors.postalCode))}
                          />
                        </Field>
                      </div>
                      <div className="mt-8 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setStep(1)}
                          className="inline-flex items-center gap-2 rounded-xl border border-ink/15 px-4 py-3.5 text-[11px] font-medium uppercase tracking-[0.18em] text-ink transition-colors hover:border-ink/40"
                        >
                          <ArrowLeft size={14} /> Back
                        </button>
                        <button
                          type="submit"
                          className="inline-flex items-center justify-center gap-2 rounded-xl bg-ink px-6 py-3.5 text-[11px] font-medium uppercase tracking-[0.2em] text-on-ink transition-colors hover:bg-gold hover:text-black-dark"
                        >
                          Continue to delivery <ArrowRight size={14} />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ---------------------------------------------------- STEP 3 */}
                  {currentStep === 3 && (
                    <div>
                      <p className="mb-5 text-sm leading-relaxed text-ink/60">
                        We&apos;ll show the delivery fee for <span className="font-medium text-ink">{canonicalState || 'your state'}</span> and let you choose how quickly you need it.
                      </p>

                      {canonicalState && !effectiveQuote && quoteLoading && (
                        <div className="mb-5 rounded-2xl border border-gold/20 bg-paper/70 p-5">
                          <div className="flex items-center gap-3">
                            <span className="h-5 w-5 animate-spin rounded-full border-2 border-gold-ink border-t-transparent" />
                            <div>
                              <p className="text-sm font-medium text-ink">Calculating delivery to {canonicalState}…</p>
                              <p className="text-xs text-ink/55">Checking the zone and current item prices.</p>
                            </div>
                          </div>
                        </div>
                      )}

                      {quoteUnavailable && (
                        <div className="mb-5 rounded-2xl border border-danger-line bg-danger-soft p-5">
                          <div className="flex items-start gap-3">
                            <AlertCircle size={18} className="mt-0.5 flex-shrink-0 text-danger" />
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-ink">
                                {quoteErrorCode === 'NO_DELIVERY_ZONE'
                                  ? `We don't deliver to ${canonicalState || 'this state'} yet`
                                  : 'Delivery could not be calculated'}
                              </p>
                              <p className="mt-1 text-xs leading-relaxed text-ink/65">
                                {quoteError ||
                                  'Please try again, or choose a different delivery address.'}
                              </p>
                              <div className="mt-4 flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={changeAddress}
                                  className="rounded-lg border border-ink/20 bg-chrome px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:border-ink/40"
                                >
                                  Change address
                                </button>
                                <button
                                  type="button"
                                  onClick={retryQuote}
                                  className="rounded-lg bg-ink px-3.5 py-2 text-xs font-medium text-on-ink transition-colors hover:bg-gold hover:text-black-dark"
                                >
                                  Try again
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {effectiveQuote && (
                        <div className="mb-6">
                          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <p className="flex items-center gap-2 text-sm font-medium text-ink">
                              <MapPin size={15} className="text-gold-ink" />
                              {effectiveQuote.zone.name} zone
                              <span className="font-normal text-ink/50">· {effectiveQuote.state}</span>
                            </p>
                            <button
                              type="button"
                              onClick={changeAddress}
                              className="text-xs font-medium text-gold-ink underline-offset-4 hover:underline"
                            >
                              Change state
                            </button>
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Delivery option">
                            {effectiveQuote.options.map((option) => {
                              const selected = selectedOption?.code === option.code
                              return (
                                <button
                                  key={option.code}
                                  type="button"
                                  role="radio"
                                  aria-checked={selected}
                                  onClick={() => {
                                    setDeliveryOption(option.code)
                                    clearFieldError('deliveryOption')
                                    setPaymentError(null)
                                  }}
                                  className={`rounded-2xl border p-4 text-left transition-all ${
                                    selected
                                      ? 'border-gold bg-gold/10 shadow-[0_10px_30px_-24px_rgba(128,96,42,0.8)]'
                                      : 'border-ink/12 bg-paper/60 hover:border-gold/50'
                                  }`}
                                >
                                  <div className="mb-2 flex items-center justify-between gap-2">
                                    <span className="flex items-center gap-2 text-sm font-medium text-ink">
                                      <span
                                        className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                                          selected ? 'border-gold-ink bg-gold-ink' : 'border-ink/30'
                                        }`}
                                      >
                                        {selected && <Check size={10} className="text-black-dark" strokeWidth={3} />}
                                      </span>
                                      {option.label}
                                    </span>
                                    <span className="font-serif text-lg text-ink">{formatNaira(option.fee)}</span>
                                  </div>
                                  <p className="text-xs text-ink/60">
                                    {option.etaLabel} · Total with delivery{' '}
                                    <span className="font-medium text-ink">{formatNaira(option.totals.total)}</span>
                                  </p>
                                </button>
                              )
                            })}
                          </div>
                          {errors.deliveryOption && (
                            <p className="mt-2 flex items-center gap-1.5 text-xs text-danger">
                              <AlertCircle size={13} /> {errors.deliveryOption}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="rounded-2xl border border-ink/10 bg-paper/50 p-4 sm:p-5">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex items-start gap-3">
                            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-gold/15 text-gold-ink">
                              <Gift size={16} strokeWidth={1.7} />
                            </span>
                            <div>
                              <p className="text-sm font-medium text-ink">This is a gift</p>
                              <p className="mt-0.5 text-xs leading-relaxed text-ink/55">
                                Add a recipient and an optional note. Gift packing slips never show prices.
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={recipient.isGift}
                            aria-label="This is a gift"
                            onClick={() => {
                              updateRecipient({ isGift: !recipient.isGift })
                              setPaymentError(null)
                            }}
                            className={`relative mt-1 inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
                              recipient.isGift ? 'bg-gold-ink' : 'bg-ink/15'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                                recipient.isGift ? 'translate-x-6' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </div>

                        <AnimatePresence initial={false}>
                          {recipient.isGift && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.2 }}
                              className="overflow-hidden"
                            >
                              <div className="mt-4 space-y-4 border-t border-ink/8 pt-4">
                                <div className="grid gap-4 sm:grid-cols-2">
                                  <Field label="Recipient's full name" error={errors.recipientName}>
                                    <input
                                      type="text"
                                      autoComplete="off"
                                      value={recipient.name}
                                      onChange={(event) => updateRecipient({ name: event.target.value })}
                                      placeholder="e.g. Chidi Okeke"
                                      maxLength={120}
                                      className={inputClass(Boolean(errors.recipientName))}
                                    />
                                  </Field>
                                  <Field label="Recipient's phone" error={errors.recipientPhone}>
                                    <input
                                      type="tel"
                                      inputMode="tel"
                                      autoComplete="off"
                                      value={recipient.phone}
                                      onChange={(event) => updateRecipient({ phone: event.target.value })}
                                      placeholder="0803 123 4567"
                                      maxLength={20}
                                      className={inputClass(Boolean(errors.recipientPhone))}
                                    />
                                  </Field>
                                </div>
                                <Field
                                  label="Gift note"
                                  optional
                                  error={errors.giftNote}
                                  hint={`${recipient.giftNote.length}/${MAX_GIFT_NOTE_LENGTH}`}
                                >
                                  <textarea
                                    rows={3}
                                    value={recipient.giftNote}
                                    onChange={(event) =>
                                      updateRecipient({
                                        giftNote: event.target.value.slice(0, MAX_GIFT_NOTE_LENGTH),
                                      })
                                    }
                                    placeholder="Write a short message for the recipient…"
                                    maxLength={MAX_GIFT_NOTE_LENGTH}
                                    className={`${inputClass(Boolean(errors.giftNote))} resize-none`}
                                  />
                                </Field>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      <div className="mt-8 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setStep(2)}
                          className="inline-flex items-center gap-2 rounded-xl border border-ink/15 px-4 py-3.5 text-[11px] font-medium uppercase tracking-[0.18em] text-ink transition-colors hover:border-ink/40"
                        >
                          <ArrowLeft size={14} /> Back
                        </button>
                        <button
                          type="submit"
                          disabled={!selectedOption || quoteLoading}
                          className="inline-flex items-center justify-center gap-2 rounded-xl bg-ink px-6 py-3.5 text-[11px] font-medium uppercase tracking-[0.2em] text-on-ink transition-colors hover:bg-gold hover:text-black-dark disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          Review order <ArrowRight size={14} />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ---------------------------------------------------- STEP 4 */}
                  {currentStep === 4 && (
                    <div>
                      <div className="space-y-3">
                        <ReviewBlock title="Contact" onEdit={() => !paymentProcessing && setStep(1)}>
                          <p className="font-medium">{contact.name}</p>
                          <p className="break-words text-ink/65">{contact.email}</p>
                          <p className="text-ink/65">{contact.phone}</p>
                        </ReviewBlock>

                        <ReviewBlock title="Delivery address" onEdit={() => !paymentProcessing && setStep(2)}>
                          <p>{shippingData.street}</p>
                          <p className="text-ink/65">
                            {shippingData.area}, {canonicalState || shippingData.state}
                            {shippingData.postalCode ? ` ${shippingData.postalCode}` : ''}
                          </p>
                          {shippingData.landmark && (
                            <p className="text-ink/55">Landmark: {shippingData.landmark}</p>
                          )}
                          <p className="text-ink/65">{shippingData.country || 'Nigeria'}</p>
                        </ReviewBlock>

                        <ReviewBlock title="Delivery & gifting" onEdit={() => !paymentProcessing && setStep(3)}>
                          {selectedOption && effectiveQuote ? (
                            <div className="space-y-1">
                              <p className="font-medium">
                                {selectedOption.label} — {formatNaira(selectedOption.fee)}
                              </p>
                              <p className="text-ink/65">
                                {selectedOption.etaLabel} · {effectiveQuote.zone.name} zone
                              </p>
                            </div>
                          ) : (
                            <p className="text-danger">
                              Delivery is not available for this address.{' '}
                              <button
                                type="button"
                                onClick={() => setStep(3)}
                                className="underline underline-offset-2"
                              >
                                Update delivery details
                              </button>
                            </p>
                          )}
                          {recipient.isGift && (
                            <div className="mt-3 rounded-xl border border-gold/20 bg-gold/5 p-3">
                              <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.16em] text-gold-ink">
                                <Gift size={12} /> Gift for {recipient.name}
                              </p>
                              <p className="mt-1 text-xs text-ink/65">{recipient.phone}</p>
                              {recipient.giftNote && (
                                <p className="mt-2 whitespace-pre-line text-xs italic leading-relaxed text-ink/75">
                                  “{recipient.giftNote}”
                                </p>
                              )}
                              <p className="mt-2 text-[11px] text-ink/50">
                                The packing slip will not include any prices.
                              </p>
                            </div>
                          )}
                        </ReviewBlock>
                      </div>

                      <div className="mt-5 rounded-2xl border border-gold/25 bg-gold/5 p-4 sm:p-5">
                        <div className="flex items-start gap-3">
                          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-gold/20 text-gold-ink">
                            <Lock size={15} strokeWidth={1.8} />
                          </span>
                          <div>
                            <p className="text-sm font-medium text-ink">Secure payment with Bachs</p>
                            <p className="mt-1 text-xs leading-relaxed text-ink/60">
                              You&apos;ll complete payment in a secure window. Your order is only marked paid after Bachs confirms the full amount in Naira.
                            </p>
                          </div>
                        </div>
                      </div>

                      {paymentNotice && (
                        <div
                          role="status"
                          className="mt-4 flex items-start gap-2.5 rounded-xl border border-gold/30 bg-gold/10 px-4 py-3 text-sm text-ink"
                        >
                          <span className="mt-0.5 h-4 w-4 flex-shrink-0 animate-spin rounded-full border-2 border-gold-ink border-t-transparent" />
                          {paymentNotice}
                        </div>
                      )}

                      {paymentError && (
                        <div
                          role="alert"
                          className="mt-4 flex items-start gap-2.5 rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger"
                        >
                          <AlertCircle size={16} className="mt-0.5 flex-shrink-0" />
                          <span>{paymentError}</span>
                        </div>
                      )}

                      {quoteUnavailable && (
                        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-ink/10 bg-paper/60 px-4 py-3 text-xs text-ink/65">
                          Delivery is unavailable right now.
                          <button type="button" onClick={() => setStep(3)} className="font-medium text-gold-ink underline underline-offset-2">
                            Change delivery details
                          </button>
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={
                          !selectedOption ||
                          quoteLoading ||
                          paymentProcessing ||
                          loading ||
                          !isOnline
                        }
                        className="mt-5 flex w-full items-center justify-center gap-2.5 rounded-xl bg-ink px-6 py-4 text-[11px] font-medium uppercase tracking-[0.22em] text-on-ink transition-colors hover:bg-gold hover:text-black-dark disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {paymentProcessing || loading ? (
                          <>
                            <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                            {paymentNotice ? 'Confirming payment…' : 'Opening secure payment…'}
                          </>
                        ) : selectedOption ? (
                          <>
                            <Lock size={13} /> Pay {formatNaira(selectedOption.totals.total)} securely
                          </>
                        ) : (
                          'Delivery quote required'
                        )}
                      </button>
                      <p className="mt-3 text-center text-[11px] leading-relaxed text-ink/45">
                        You will be redirected to a confirmation page once payment is verified. No order is placed if payment fails or is cancelled.
                      </p>

                      <div className="mt-5 flex justify-start">
                        <button
                          type="button"
                          disabled={paymentProcessing || loading}
                          onClick={() => setStep(3)}
                          className="inline-flex items-center gap-2 rounded-xl border border-ink/15 px-4 py-3 text-[11px] font-medium uppercase tracking-[0.18em] text-ink transition-colors hover:border-ink/40 disabled:opacity-45"
                        >
                          <ArrowLeft size={14} /> Back to delivery options
                        </button>
                      </div>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </form>

            {/* Mobile summary */}
            <details className="group rounded-2xl border border-gold/25 bg-chrome p-4 lg:hidden">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-2.5 text-sm font-medium text-ink">
                  <ShoppingBag size={16} className="text-gold-ink" />
                  Order summary
                  <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-normal text-ink/60">
                    {items.reduce((sum, item) => sum + item.quantity, 0)} items
                  </span>
                </span>
                <span className="flex items-center gap-2 text-sm font-medium text-ink">
                  {selectedOption ? formatNaira(selectedOption.totals.total) : 'View'}
                  <ArrowRight size={14} className="transition-transform group-open:rotate-90" />
                </span>
              </summary>
              <div className="mt-4 border-t border-ink/8 pt-4">
                <SummaryCard
                  quote={effectiveQuote}
                  selectedOption={selectedOption}
                  cartItems={items}
                  loading={quoteLoading}
                  hideTitle
                />
              </div>
            </details>

            {/* Desktop sticky summary */}
            <aside className="hidden lg:block lg:sticky lg:top-28">
              <div className="rounded-2xl border border-gold/25 bg-chrome p-6 shadow-[0_18px_50px_-30px_rgba(26,23,20,0.3)]">
                <SummaryCard
                  quote={effectiveQuote}
                  selectedOption={selectedOption}
                  cartItems={items}
                  loading={quoteLoading}
                />
              </div>
            </aside>
          </div>

          <p className="mt-7 flex items-center justify-center gap-2 text-center text-[11px] text-ink/45">
            <Package size={13} strokeWidth={1.5} /> Packed with care in Abuja · Questions?{' '}
            <Link href="/contact" className="text-gold-ink underline-offset-4 hover:underline">
              Contact support
            </Link>
          </p>
        </div>
      </div>
    </div>
  )
}

function MailIcon() {
  return (
    <span className="mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center text-gold-ink">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4" aria-hidden="true">
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m3 7 9 6 9-6" />
      </svg>
    </span>
  )
}
