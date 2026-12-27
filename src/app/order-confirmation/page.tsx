'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { motion } from 'framer-motion'
import { Check, Package, Truck, Mail, ArrowRight, Calendar, Phone, Gift, MapPin, Clock } from 'lucide-react'
import Link from 'next/link'
import PrintableReceipt from '@/components/PrintableReceipt'
import Logo from '@/components/Logo'
import LogoLoader from '@/components/LogoLoader'
import NewsletterSignup from '@/components/NewsletterSignup'
import { formatNaira } from '@/lib/pricing'

interface ConfirmationAddress {
  street: string
  city?: string
  area?: string
  landmark?: string
  state: string
  postalCode?: string
  country: string
}

interface ConfirmationItem {
  name: string
  quantity: number
  price: number
}

interface StoredOrder {
  orderNumber?: string
  trackingNumber?: string
  paymentReference?: string
  customerName?: string
  customerEmail?: string
  customerPhone?: string
  items?: ConfirmationItem[]
  shippingAddress?: ConfirmationAddress
  recipientName?: string | null
  recipientPhone?: string | null
  giftNote?: string | null
  deliveryZoneName?: string | null
  deliveryOption?: string | null
  deliveryOptionLabel?: string | null
  deliveryEtaLabel?: string | null
  deliveryArea?: string | null
  deliveryLandmark?: string | null
  subtotal?: number
  shippingCost?: number
  discountTotal?: number
  tax?: number
  total?: number
}

function OrderConfirmationContent() {
  const searchParams = useSearchParams()
  const [orderNumber, setOrderNumber] = useState('')
  const [orderDate, setOrderDate] = useState('')
  const [paymentReference, setPaymentReference] = useState('')
  const [totalAmount, setTotalAmount] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [trackingNumber, setTrackingNumber] = useState('')
  const [loading, setLoading] = useState(true)
  const [mounted, setMounted] = useState(false)

  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [orderItems, setOrderItems] = useState<ConfirmationItem[]>([])
  const [orderSubtotal, setOrderSubtotal] = useState(0)
  const [orderShipping, setOrderShipping] = useState(0)
  const [orderDiscount, setOrderDiscount] = useState(0)
  const [orderTax, setOrderTax] = useState(0)
  const [shippingAddr, setShippingAddr] = useState<ConfirmationAddress | undefined>(undefined)
  const [recipientName, setRecipientName] = useState('')
  const [recipientPhone, setRecipientPhone] = useState('')
  const [giftNote, setGiftNote] = useState('')
  const [deliveryZoneName, setDeliveryZoneName] = useState('')
  const [deliveryOptionLabel, setDeliveryOptionLabel] = useState('')
  const [deliveryOption, setDeliveryOption] = useState('')
  const [deliveryEtaLabel, setDeliveryEtaLabel] = useState('')
  const [deliveryArea, setDeliveryArea] = useState('')
  const [deliveryLandmark, setDeliveryLandmark] = useState('')

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!mounted) return

    const reference = searchParams.get('ref')
    const tracking = searchParams.get('tracking')
    const paymentRef = searchParams.get('payment_ref')
    const amount = searchParams.get('amount')
    const email = searchParams.get('email')

    if (reference) {
      setOrderNumber(reference)
    } else {
      const timestamp = Date.now()
      const random = Math.random().toString(36).slice(2, 6).toUpperCase()
      setOrderNumber(`AMP-${timestamp}-${random}`)
    }

    if (tracking) {
      setTrackingNumber(tracking)
    } else if (reference) {
      setTrackingNumber(
        `TRK-${reference.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()}-${Date.now().toString().slice(-6)}`
      )
    } else {
      setTrackingNumber(`TRK-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`)
    }

    setPaymentReference(paymentRef || reference || '')
    if (amount) setTotalAmount(amount)
    if (email) setCustomerEmail(email)

    setOrderDate(
      new Date().toLocaleDateString('en-NG', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    )

    setLoading(false)
  }, [searchParams, mounted])

  useEffect(() => {
    if (!mounted) return
    try {
      const stored = sessionStorage.getItem('lastOrder')
      if (!stored) return
      const data = JSON.parse(stored) as StoredOrder

      if (data.orderNumber && !searchParams.get('ref')) setOrderNumber(data.orderNumber)
      if (data.trackingNumber && !searchParams.get('tracking')) setTrackingNumber(data.trackingNumber)
      if (data.paymentReference && !searchParams.get('payment_ref')) setPaymentReference(data.paymentReference)
      if (data.customerEmail && !searchParams.get('email')) setCustomerEmail(data.customerEmail)
      if (typeof data.total === 'number' && !searchParams.get('amount')) setTotalAmount(formatNaira(data.total))
      if (data.customerName) setCustomerName(data.customerName)
      if (data.customerPhone) setCustomerPhone(data.customerPhone)
      if (Array.isArray(data.items)) setOrderItems(data.items)
      if (typeof data.subtotal === 'number') setOrderSubtotal(data.subtotal)
      if (typeof data.shippingCost === 'number') setOrderShipping(data.shippingCost)
      if (typeof data.discountTotal === 'number') setOrderDiscount(data.discountTotal)
      if (typeof data.tax === 'number') setOrderTax(data.tax)
      if (data.shippingAddress) setShippingAddr(data.shippingAddress)
      if (data.recipientName) setRecipientName(data.recipientName)
      if (data.recipientPhone) setRecipientPhone(data.recipientPhone)
      if (data.giftNote) setGiftNote(data.giftNote)
      if (data.deliveryZoneName) setDeliveryZoneName(data.deliveryZoneName)
      if (data.deliveryOptionLabel) setDeliveryOptionLabel(data.deliveryOptionLabel)
      if (data.deliveryOption) setDeliveryOption(data.deliveryOption)
      if (data.deliveryEtaLabel) setDeliveryEtaLabel(data.deliveryEtaLabel)
      setDeliveryArea(data.deliveryArea || data.shippingAddress?.area || data.shippingAddress?.city || '')
      setDeliveryLandmark(data.deliveryLandmark || data.shippingAddress?.landmark || '')
    } catch {
      // Confirmation still renders from URL params.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted])

  const preparationTimeframe = deliveryOption === 'express' ? 'Prioritised same day' : '1–2 business days'

  const nextSteps = [
    {
      icon: <Mail size={20} strokeWidth={1.5} />,
      title: 'Order Confirmation',
      description: 'Your confirmation email with complete order details is on its way to your inbox.',
      status: 'completed',
    },
    {
      icon: <Package size={20} strokeWidth={1.5} />,
      title: 'Preparation',
      description: 'We carefully inspect, wrap and pack your jewellery with meticulous attention to every detail.',
      status: 'pending',
      timeframe: preparationTimeframe,
    },
    {
      icon: <Truck size={20} strokeWidth={1.5} />,
      title: 'Secure Delivery',
      description: deliveryOptionLabel
        ? `Your order travels by ${deliveryOptionLabel.toLowerCase()}${deliveryZoneName ? ` to the ${deliveryZoneName} zone` : ''}. We will email tracking details as soon as it is on its way.`
        : 'Your treasures will be beautifully packaged and delivered with care to your doorstep.',
      status: 'pending',
      timeframe: deliveryEtaLabel || '3–5 business days',
    },
  ]

  if (loading || !mounted) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper pt-24 pb-16">
        <LogoLoader message="Loading your order details..." />
      </div>
    )
  }

  const area = deliveryArea || shippingAddr?.area || shippingAddr?.city || ''
  const landmark = deliveryLandmark || shippingAddr?.landmark || ''
  const hasDeliveryDetails = Boolean(deliveryOptionLabel || deliveryZoneName || deliveryEtaLabel || recipientName)

  return (
    <div className="min-h-screen bg-paper pt-24 pb-16">
      <div className="section-shell">
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto max-w-4xl text-center"
        >
          <div className="mb-10 flex justify-center">
            <Logo variant="wordmark" className="h-7 w-52" priority />
          </div>

          <motion.div
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="mx-auto mb-8 flex h-20 w-20 items-center justify-center rounded-full bg-gold"
          >
            <Check size={36} className="text-black-dark" strokeWidth={2} />
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.4 }}
            className="mb-12"
          >
            <h1 className="mb-4 font-serif text-3xl font-light text-ink md:text-4xl">
              Your Order is Confirmed
            </h1>
            <p className="mx-auto max-w-2xl text-lg text-ink/65">
              Thank you for choosing AMAPELS. We are honoured to help you choose and deliver your exquisite jewellery with care.
            </p>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.6 }}
            className="mb-12 border border-gold/20 bg-chrome p-8 text-left md:p-12"
          >
            <div className="grid gap-8 md:grid-cols-2">
              <div>
                <h2 className="mb-6 font-serif text-xl text-ink">Order Details</h2>
                <div className="space-y-5">
                  <div className="flex items-center gap-4">
                    <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-surface-2">
                      <Package size={18} className="text-ink/65" strokeWidth={1.5} />
                    </div>
                    <div>
                      <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.22em] text-ink/60">Order Number</p>
                      <p className="font-mono text-sm font-medium text-ink">{orderNumber}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-surface-2">
                      <Truck size={18} className="text-ink/65" strokeWidth={1.5} />
                    </div>
                    <div>
                      <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.22em] text-ink/60">Tracking Number</p>
                      <p className="font-mono text-sm font-medium text-gold-ink">{trackingNumber}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-surface-2">
                      <Calendar size={18} className="text-ink/65" strokeWidth={1.5} />
                    </div>
                    <div>
                      <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.22em] text-ink/60">Order Date</p>
                      <p className="text-sm font-medium text-ink">{orderDate}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-surface-2">
                      <Mail size={18} className="text-ink/65" strokeWidth={1.5} />
                    </div>
                    <div>
                      <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.22em] text-ink/60">Confirmation Email</p>
                      <p className="break-all text-sm font-medium text-ink">{customerEmail || 'Sent to your email'}</p>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <h3 className="mb-6 font-serif text-xl text-ink">Payment Information</h3>
                <div className="mb-6 space-y-4">
                  <div className="border border-gold/20 bg-surface-2/60 p-4">
                    <div className="mb-1 flex items-center gap-2">
                      <Check size={14} className="text-gold-ink" />
                      <span className="text-sm font-medium text-ink">Payment Successful</span>
                    </div>
                    <p className="text-xs text-ink/65">Your payment has been verified in full</p>
                  </div>

                  <div>
                    <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.22em] text-ink/60">Payment Reference</p>
                    <p className="break-all font-mono text-sm font-medium text-ink">{paymentReference || 'Confirmed'}</p>
                  </div>

                  {totalAmount && (
                    <div>
                      <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.22em] text-ink/60">Total Amount</p>
                      <p className="text-xl font-medium text-ink">{totalAmount}</p>
                    </div>
                  )}
                </div>

                <h3 className="mb-4 font-serif text-xl text-ink">Quick Actions</h3>
                <div className="space-y-3">
                  <PrintableReceipt
                    orderNumber={orderNumber}
                    trackingNumber={trackingNumber}
                    paymentReference={paymentReference}
                    orderDate={orderDate}
                    customerEmail={customerEmail}
                    customerName={customerName}
                    customerPhone={customerPhone}
                    totalAmount={totalAmount || '₦0.00'}
                    items={orderItems}
                    subtotal={orderSubtotal}
                    shippingCost={orderShipping}
                    discountTotal={orderDiscount}
                    tax={orderTax}
                    deliveryOptionLabel={deliveryOptionLabel || null}
                    deliveryEtaLabel={deliveryEtaLabel || null}
                    deliveryZoneName={deliveryZoneName || null}
                    recipientName={recipientName || null}
                    recipientPhone={recipientPhone || null}
                    giftNote={giftNote || null}
                    shippingAddress={shippingAddr}
                  />

                  <Link
                    href={`/track-order?orderNumber=${encodeURIComponent(orderNumber)}`}
                    className="flex w-full items-center justify-center gap-2.5 border border-ink/15 px-6 py-3.5 text-[10px] font-medium uppercase tracking-[0.22em] text-ink transition-all hover:border-gold hover:text-gold-ink sm:text-[11px]"
                  >
                    Track Order
                    <ArrowRight size={13} />
                  </Link>

                  <Link
                    href="/shop"
                    className="block w-full text-center text-xs font-medium uppercase tracking-[0.18em] text-ink/60 transition-colors hover:text-ink"
                  >
                    Continue Shopping
                  </Link>
                </div>
              </div>
            </div>

            {hasDeliveryDetails && (
              <div className="mt-10 grid gap-6 border-t border-ink/8 pt-8 md:grid-cols-2">
                <div>
                  <h3 className="mb-4 flex items-center gap-2 font-serif text-xl text-ink">
                    <MapPin size={17} className="text-gold-ink" strokeWidth={1.6} /> Delivery
                  </h3>
                  <div className="space-y-1.5 text-sm leading-relaxed text-ink/70">
                    {deliveryOptionLabel && (
                      <p className="font-medium text-ink">
                        {deliveryOptionLabel}
                        {deliveryEtaLabel ? ` · ${deliveryEtaLabel}` : ''}
                      </p>
                    )}
                    {deliveryZoneName && <p>{deliveryZoneName} zone</p>}
                    {shippingAddr && (
                      <p className="pt-1">
                        {shippingAddr.street}
                        <br />
                        {area}
                        {shippingAddr.postalCode ? ` ${shippingAddr.postalCode}` : ''}, {shippingAddr.state}
                        <br />
                        {shippingAddr.country}
                        {landmark ? (
                          <>
                            <br />
                            <span className="text-ink/55">Landmark: {landmark}</span>
                          </>
                        ) : null}
                      </p>
                    )}
                    {deliveryEtaLabel && (
                      <p className="flex items-center gap-1.5 pt-2 text-xs text-ink/55">
                        <Clock size={13} /> Estimated delivery: {deliveryEtaLabel}
                      </p>
                    )}
                  </div>
                </div>

                {recipientName && (
                  <div>
                    <h3 className="mb-4 flex items-center gap-2 font-serif text-xl text-ink">
                      <Gift size={17} className="text-gold-ink" strokeWidth={1.6} /> Gift Recipient
                    </h3>
                    <div className="space-y-1.5 text-sm leading-relaxed text-ink/70">
                      <p className="font-medium text-ink">{recipientName}</p>
                      {recipientPhone && <p>{recipientPhone}</p>}
                      {giftNote && (
                        <blockquote className="mt-3 border-l-2 border-gold/50 bg-gold/5 px-3 py-2 text-xs italic text-ink/75">
                          “{giftNote}”
                        </blockquote>
                      )}
                      <p className="pt-2 text-xs text-ink/50">Gift packing slips never include prices.</p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.7 }}
            className="mb-12"
          >
            <NewsletterSignup
              defaultEmail={customerEmail}
              orderReference={orderNumber}
              source="order-confirmation"
              defaultSubscribed={searchParams.get('newsletter') === '1'}
            />
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.8 }}
            className="text-left"
          >
            <h2 className="mb-8 text-center font-serif text-2xl text-ink md:text-3xl">What Happens Next?</h2>

            <div className="grid gap-6 md:grid-cols-3">
              {nextSteps.map((step, index) => (
                <motion.div
                  key={step.title}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.6, delay: 0.8 + index * 0.1 }}
                  className="relative border border-gold/20 bg-chrome p-6"
                >
                  {step.status === 'completed' && (
                    <div className="absolute right-4 top-4 flex h-6 w-6 items-center justify-center rounded-full bg-gold">
                      <Check size={12} className="text-black-dark" strokeWidth={2} />
                    </div>
                  )}

                  <div
                    className={`mb-4 flex h-12 w-12 items-center justify-center rounded-full ${
                      step.status === 'completed' ? 'bg-gold text-black-dark' : 'bg-surface-2 text-ink/65'
                    }`}
                  >
                    {step.icon}
                  </div>

                  <h3 className="mb-2 font-serif text-lg text-ink">{step.title}</h3>
                  <p className="mb-3 text-sm leading-relaxed text-ink/65">{step.description}</p>

                  {step.timeframe && (
                    <div className="inline-flex items-center gap-2 bg-surface-2 px-3 py-1.5">
                      <div className="h-1.5 w-1.5 rounded-full bg-gold" />
                      <span className="text-[10px] font-medium uppercase tracking-wider text-ink/60">
                        {step.timeframe}
                      </span>
                    </div>
                  )}
                </motion.div>
              ))}
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 1.2 }}
            className="mt-16 border border-gold/15 bg-surface-2/50 p-8 text-center"
          >
            <h3 className="mb-3 font-serif text-xl text-ink">We Are Here to Help</h3>
            <p className="mx-auto mb-6 max-w-lg text-sm text-ink/65">
              Our dedicated team is ready to assist you with any questions about your order or jewellery care.
            </p>

            <div className="flex flex-col justify-center gap-4 sm:flex-row">
              <Link
                href="/contact"
                className="btn-premium inline-flex items-center justify-center gap-2.5 bg-ink px-6 py-3.5 text-[10px] font-medium uppercase tracking-[0.22em] text-on-ink transition-all hover:bg-gold hover:text-black-dark sm:text-[11px]"
              >
                <Mail size={13} />
                Contact Support
              </Link>

              <a
                href="tel:+2348161238148"
                className="btn-premium inline-flex items-center justify-center gap-2.5 border border-ink/15 px-6 py-3.5 text-[10px] font-medium uppercase tracking-[0.22em] text-ink transition-all hover:border-gold hover:text-gold-ink sm:text-[11px]"
              >
                <Phone size={13} />
                Call Us: 0816 123 8148
              </a>
            </div>
          </motion.div>
        </motion.div>
      </div>
    </div>
  )
}

export default function OrderConfirmationPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-paper pt-24 pb-16">
          <div className="text-center">
            <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-ink border-t-transparent" />
            <p className="text-sm text-ink/65">Loading...</p>
          </div>
        </div>
      }
    >
      <OrderConfirmationContent />
    </Suspense>
  )
}
