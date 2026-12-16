'use client'

import { useState, useEffect, useCallback, useMemo, memo, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { ArrowLeft, ArrowRight, Check, Lock, CreditCard, Truck, AlertCircle, WifiOff, User, LogOut } from 'lucide-react'
import Link from 'next/link'
import Image from 'next/image'
import { useCartStore } from '@/store/newCartStore'
import {
  useCheckoutStore,
  type ShippingData
} from '@/store/checkoutStore'
import { openBachsCheckout } from '@/lib/bachsClient'
import { calculateTotals, formatNaira } from '@/lib/pricing'
import { customerLogout, isCustomerAuthenticated, getCachedSession, getServerSession } from '@/lib/customerAuth'
import Toast from '@/components/Toast'

// Saved guest checkout details (localStorage) so returning customers don't retype everything
const CUSTOMER_INFO_KEY = 'amapels_checkout_info'

// Memoized step configuration
const CHECKOUT_STEPS = [
  { id: 1, title: 'Delivery Information', icon: Truck },
  { id: 2, title: 'Review & Pay', icon: Check }
] as const

// Nigerian states for dropdown (all 36 states + FCT)
const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
  'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT - Abuja', 'Gombe',
  'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos',
  'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto',
  'Taraba', 'Yobe', 'Zamfara'
] as const

// Memoized input field component for better performance
const OptimizedInput = memo<{
  label: string
  type?: string
  value: string
  onChange: (value: string) => void
  required?: boolean
  placeholder?: string
  maxLength?: number
  error?: string
  disabled?: boolean
}>((props) => {
  const { label, type = 'text', value, onChange, required, placeholder, maxLength, error, disabled } = props
  
  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    onChange(e.target.value)
  }, [onChange])

  return (
    <div>
      <label className="block text-sm font-medium text-ink mb-2">
        {label} {required && '*'}
      </label>
      <input
        type={type}
        required={required}
        value={value}
        onChange={handleChange}
        disabled={disabled}
        className={`w-full px-3 py-2.5 md:px-4 md:py-3 border rounded-xl focus:ring-2 focus:ring-gold-ink/30 focus:border-ink outline-none transition-colors text-base ${
          error ? 'border-danger' : 'border-ink/45'
        } ${disabled ? 'bg-ink/5 text-ink/65 cursor-not-allowed' : ''}`}
        placeholder={placeholder}
        maxLength={maxLength}
        style={{ fontSize: '16px' }} // Prevents zoom on iOS
      />
      {error && <p className="text-danger text-xs mt-1">{error}</p>}
    </div>
  )
})
OptimizedInput.displayName = 'OptimizedInput'

// Memoized select field component
const OptimizedSelect = memo<{
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean
  options: readonly string[]
  placeholder?: string
  error?: string
}>((props) => {
  const { label, value, onChange, required, options, placeholder, error } = props
  
  const handleChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    onChange(e.target.value)
  }, [onChange])

  return (
    <div>
      <label className="block text-sm font-medium text-ink mb-2">
        {label} {required && '*'}
      </label>
      <select
        required={required}
        value={value}
        onChange={handleChange}
        className={`w-full px-3 py-2.5 md:px-4 md:py-3 border rounded-xl focus:ring-2 focus:ring-gold-ink/30 focus:border-ink outline-none transition-colors text-base ${
          error ? 'border-danger' : 'border-ink/45'
        }`}
        style={{ fontSize: '16px' }} // Prevents zoom on iOS
      >
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((option) => (
          <option key={option} value={option}>{option}</option>
        ))}
      </select>
      {error && <p className="text-danger text-xs mt-1">{error}</p>}
    </div>
  )
})
OptimizedSelect.displayName = 'OptimizedSelect'

export default function CheckoutPage() {
  const router = useRouter()
  const [mounted, setMounted] = useState(false)
  const [showToast, setShowToast] = useState(false)
  const [toastMessage, setToastMessage] = useState('')
  const [toastType, setToastType] = useState<'success' | 'error'>('success')
  const [isOnline, setIsOnline] = useState(true)
  const [paymentProcessing, setPaymentProcessing] = useState(false)
  const completionHandledRef = useRef(false)
  const [marketingOptIn, setMarketingOptIn] = useState(false)
  
  // Returning-customer session (optional — guests check out without it)
  const [customerSession, setCustomerSession] = useState<{ email: string; name: string } | null>(null)
  
  // Store hooks with error handling
  const { items, getSubtotal, clearCart, syncPrices, isLoaded } = useCartStore()
  const {
    currentStep,
    shippingData,
    loading,
    errors,
    setStep,
    nextStep,
    updateShipping,
    setLoading,
    validateShipping,
    clearErrors,
    resetCheckout
  } = useCheckoutStore()

  // Memoized calculations for performance
  const totals = useMemo(() => calculateTotals(getSubtotal()), [getSubtotal])
  const { subtotal, shipping, tax, total } = totals

  // Effects with error handling
  useEffect(() => {
    setMounted(true)
    
    // Check network connectivity
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)
    
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    
    // Initial connectivity check
    setIsOnline(navigator.onLine)
    
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  // Load returning-customer session and saved guest details on mount
  useEffect(() => {
    const checkAuth = async () => {
      try {
        const authenticated = await isCustomerAuthenticated()
        if (authenticated) {
          const session = getCachedSession() || await getServerSession()
          setCustomerSession(session)
        }
      } catch {
        setCustomerSession(null)
      }
    }
    if (mounted) {
      checkAuth()
    }
  }, [mounted])

  // Pre-fill form for returning guests (saved after their last order)
  useEffect(() => {
    if (!mounted) return
    try {
      const saved = localStorage.getItem(CUSTOMER_INFO_KEY)
      if (!saved) return
      const info = JSON.parse(saved) as Partial<ShippingData>
      const patch: Partial<ShippingData> = {}
      const fields: (keyof ShippingData)[] = ['firstName', 'lastName', 'email', 'phone', 'address', 'city', 'state', 'postalCode', 'country']
      for (const field of fields) {
        if (typeof info[field] === 'string' && info[field] && !shippingData[field]) {
          patch[field] = info[field]
        }
      }
      if (Object.keys(patch).length > 0) {
        updateShipping(patch)
      }
    } catch {
      // Ignore corrupt saved details
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted])

  // Pre-fill shipping email from authenticated session
  useEffect(() => {
    if (customerSession?.email && !shippingData.email) {
      updateShipping({ email: customerSession.email })
    }
    if (customerSession?.name && !shippingData.firstName && !shippingData.lastName) {
      const parts = customerSession.name.split(' ')
      updateShipping({ firstName: parts[0] || '', lastName: parts.slice(1).join(' ') || '' })
    }
  }, [customerSession, shippingData.email, shippingData.firstName, shippingData.lastName, updateShipping])

  // Redirect if cart is empty (only after hydration)
  useEffect(() => {
    if (mounted && isLoaded && items.length === 0) {
      router.push('/cart')
    }
  }, [mounted, isLoaded, items.length, router])

  // Enhanced form handlers with retry logic
  const handleShippingSubmit = useCallback((e: React.FormEvent) => {
    e.preventDefault()
    clearErrors()
    
    try {
      if (validateShipping()) {
        nextStep()
      }
    } catch (error) {
      console.error('Shipping validation error:', error)
      setToastMessage('Form validation failed. Please check your information.')
      setToastType('error')
      setShowToast(true)
    }
  }, [validateShipping, nextStep, clearErrors])

  const handleLogout = useCallback(async () => {
    await customerLogout()
    setCustomerSession(null)
  }, [])

  // Ask the server to check the Bachs session. The webhook may land first, so a
  // 409 just means "not final yet" and is retried for a short while.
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

        if (response.ok && result?.success && result?.order) {
          return result.order
        }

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

  const redirectToConfirmation = useCallback((order: any) => {
    const orderNumber = order?.orderNumber || ''
    const trackingNumber =
      order?.trackingNumber ||
      `TRK-${String(orderNumber).replace(/[^a-zA-Z0-9]/g, '').toUpperCase()}-${Date.now().toString().slice(-6)}`
    const amount = formatNaira(Number(order?.total ?? total))

    const confirmationParams = new URLSearchParams({
      ref: orderNumber,
      tracking: trackingNumber,
      payment_ref: order?.paymentReference || '',
      amount,
      email: order?.customerEmail || shippingData.email.trim(),
      newsletter: '0',
    })

    // Store order data for the receipt on the confirmation page.
    try {
      sessionStorage.setItem(
        'lastOrder',
        JSON.stringify({
          customerName: order?.customerName,
          customerPhone: order?.customerPhone,
          items: (order?.items || []).map((item: any) => ({
            name: item.name,
            quantity: item.quantity,
            price: item.price,
          })),
          shippingAddress: order?.shippingAddress,
          subtotal: order?.subtotal ?? subtotal,
          shippingCost: order?.shippingCost ?? shipping,
          tax: order?.tax ?? tax,
        })
      )
    } catch {}

    // Remember customer details for next time (guest convenience).
    try {
      localStorage.setItem(
        CUSTOMER_INFO_KEY,
        JSON.stringify({
          firstName: shippingData.firstName.trim(),
          lastName: shippingData.lastName.trim(),
          email: shippingData.email.trim(),
          phone: shippingData.phone.trim(),
          address: shippingData.address.trim(),
          city: shippingData.city.trim(),
          state: shippingData.state.trim(),
          postalCode: shippingData.postalCode.trim(),
          country: shippingData.country.trim(),
        })
      )
    } catch {}

    clearCart()
    resetCheckout()

    window.location.href = `/order-confirmation?${confirmationParams.toString()}`
  }, [total, subtotal, shipping, tax, shippingData, clearCart, resetCheckout])

  // Create the checkout on our server, then pay in the Bachs overlay.
  const handleBachsPayment = useCallback(async () => {
    if (paymentProcessing || loading) return

    if (!isOnline) {
      setToastMessage('❌ No internet connection. Please check your network and try again.')
      setToastType('error')
      setShowToast(true)
      return
    }

    if (!shippingData.email || !shippingData.firstName || !shippingData.lastName) {
      setToastMessage('❌ Please complete your delivery information.')
      setToastType('error')
      setShowToast(true)
      return
    }

    if (items.length === 0 || total <= 0) {
      setToastMessage('❌ Your bag is empty.')
      setToastType('error')
      setShowToast(true)
      return
    }

    completionHandledRef.current = false
    setPaymentProcessing(true)
    setLoading(true)

    try {
      setToastMessage('🔄 Opening secure payment...')
      setToastType('success')
      setShowToast(true)

      const response = await fetch('/api/bachs/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: {
            name: `${shippingData.firstName.trim()} ${shippingData.lastName.trim()}`,
            email: shippingData.email.trim(),
            phone: shippingData.phone.trim(),
          },
          shippingAddress: {
            street: shippingData.address.trim(),
            city: shippingData.city.trim(),
            state: shippingData.state.trim(),
            postalCode: shippingData.postalCode.trim(),
            country: shippingData.country.trim(),
          },
          items: items.map((item) => ({ productId: item.id, quantity: item.quantity })),
          marketingOptIn,
          expectedTotal: total,
        }),
      })

      const result = await response.json().catch(() => ({} as any))

      if (!response.ok) {
        if (result?.code === 'PRICE_CHANGED') {
          if (Array.isArray(result.items)) {
            syncPrices(
              Object.fromEntries(
                result.items.map((item: any) => [item.productId, Number(item.price)])
              )
            )
          }
          throw new Error('Bag prices were updated. Please check the new total and try again.')
        }
        throw new Error(result?.error || 'Could not start the payment')
      }

      await openBachsCheckout(result.checkoutUrl, (event) => {
        if (event.type === 'checkout.completed') {
          if (completionHandledRef.current) return
          completionHandledRef.current = true

          setToastMessage('🎉 Payment received! Confirming your order...')
          setToastType('success')
          setShowToast(true)

          confirmOrder(result.checkoutId)
            .then((order) => redirectToConfirmation(order))
            .catch((error) => {
              console.error('Order confirmation failed:', error)
              setToastMessage(
                `Payment received, but we could not confirm the order automatically. Reference: ${result.reference}. Please contact support if you do not receive an email.`
              )
              setToastType('error')
              setShowToast(true)
              setLoading(false)
              setPaymentProcessing(false)
            })
          return
        }

        if (event.type === 'checkout.failed') {
          setToastMessage('❌ Payment failed. Please try another payment method.')
          setToastType('error')
          setShowToast(true)
          setLoading(false)
          setPaymentProcessing(false)
          return
        }

        if (event.type === 'checkout.expired') {
          setToastMessage('❌ The payment window expired. Please try again.')
          setToastType('error')
          setShowToast(true)
          setLoading(false)
          setPaymentProcessing(false)
          return
        }

        if (event.type === 'checkout.error') {
          console.error('Bachs checkout error:', event.data)
          setToastMessage('❌ The payment window could not start. Please try again.')
          setToastType('error')
          setShowToast(true)
          setLoading(false)
          setPaymentProcessing(false)
          return
        }

        if (event.type === 'checkout.closed' && !completionHandledRef.current) {
          setToastMessage('Payment was cancelled')
          setToastType('error')
          setShowToast(true)
          setLoading(false)
          setPaymentProcessing(false)
        }
      })
    } catch (error) {
      console.error('Payment start failed:', error)
      setToastMessage(
        error instanceof Error && error.message
          ? `❌ ${error.message}`
          : '❌ Payment failed. Please try again or contact support.'
      )
      setToastType('error')
      setShowToast(true)
      setLoading(false)
      setPaymentProcessing(false)
    }
  }, [
    paymentProcessing,
    loading,
    isOnline,
    shippingData,
    items,
    total,
    marketingOptIn,
    setLoading,
    confirmOrder,
    redirectToConfirmation,
    syncPrices,
  ])

  // Optimized input change handlers using proper typing
  const handleShippingChange = useCallback((field: keyof ShippingData) => 
    (value: string) => updateShipping({ [field]: value }), [updateShipping])

  // Step navigation handlers
  const goToShipping = useCallback(() => setStep(1), [setStep])

  // Enhanced loading state with error handling
  if (!mounted || !isLoaded) {
    return (
      <div className="min-h-screen bg-paper pt-28 pb-16 flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-ink border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-ink/70">Loading checkout...</p>
          {!isOnline && (
            <div className="flex items-center justify-center gap-2 mt-4 text-danger">
              <WifiOff size={16} />
              <span className="text-sm">No internet connection</span>
            </div>
          )}
        </div>
      </div>
    )
  }

  // Redirect if no items (after loading)
  if (items.length === 0) {
    return null
  }

  return (
    <div className="min-h-screen bg-paper pt-20 sm:pt-24 md:pt-28 pb-8 sm:pb-12 md:pb-16">
      {/* Toast Notification */}
      <Toast
        message={toastMessage}
        type={toastType}
        isVisible={showToast}
        onClose={() => setShowToast(false)}
        duration={5000}
      />
      
      {/* System Status Bar */}
      {!isOnline && (
        <div className="fixed top-16 sm:top-20 left-0 right-0 z-50 bg-red-600 text-white px-4 py-2 text-sm safe-top">
          <div className="section-shell flex items-center justify-center gap-2">
            <AlertCircle size={16} />
            <span className="text-center">No internet connection. Please check your network.</span>
          </div>
        </div>
      )}
      
      <div className="section-shell">
        <div className="mb-6 md:mb-8">
          <Link 
            href="/cart"
            className="inline-flex items-center gap-2 text-ink/70 hover:text-ink transition-colors text-sm uppercase tracking-wider"
          >
            <ArrowLeft size={16} />
            <span className="hidden sm:inline">Return to Bag</span>
            <span className="sm:hidden">Back</span>
          </Link>
        </div>

        {/* Progress Steps */}
        <div className="mb-8 md:mb-12">
          {/* Mobile Progress - Vertical Stack */}
          <div className="block md:hidden">
            <div className="bg-chrome rounded-2xl border border-gold/30 p-4 mb-6">
              <div className="text-center mb-4">
                <div className="text-lg font-medium text-ink">
                  Step {currentStep} of {CHECKOUT_STEPS.length}
                </div>
                <div className="text-sm text-ink/70 mt-1">
                  {CHECKOUT_STEPS[currentStep - 1]?.title}
                </div>
              </div>
              <div className="w-full bg-ink/10 rounded-full h-2">
                <div 
                  className="bg-ink h-2 rounded-full transition-all duration-300"
                  style={{ width: `${(currentStep / CHECKOUT_STEPS.length) * 100}%` }}
                />
              </div>
            </div>
          </div>

          {/* Desktop Progress - Horizontal */}
          <div className="hidden md:block">
            <div className="flex items-center justify-between max-w-2xl mx-auto">
              {CHECKOUT_STEPS.map((step, index) => {
                const IconComponent = step.icon
                const isCompleted = currentStep > step.id
                const isCurrent = currentStep === step.id
                
                return (
                  <div key={step.id} className="flex items-center">
                    <div className={`flex items-center justify-center w-12 h-12 rounded-full border-2 transition-all duration-300 ${
                      isCompleted || isCurrent
                        ? 'bg-ink border-ink text-on-ink'
                        : 'border-gold text-ink/65'
                    }`}>
                      {isCompleted ? (
                        <Check size={20} />
                      ) : (
                        <IconComponent size={20} />
                      )}
                    </div>
                    
                    {index < CHECKOUT_STEPS.length - 1 && (
                      <div className={`w-16 h-0.5 mx-4 transition-all duration-300 ${
                        isCompleted ? 'bg-ink' : 'bg-ink/10'
                      }`} />
                    )}
                  </div>
                )
              })}
            </div>
            
            <div className="text-center mt-4">
              <p className="text-sm font-medium text-ink">
                {CHECKOUT_STEPS[currentStep - 1]?.title}
              </p>
            </div>
          </div>
        </div>

        {/* Account Info Bar */}
        {customerSession && (
          <div className="mb-6 bg-surface-2/30 border border-gold/20 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <User size={16} className="text-gold-ink" />
              <span className="text-sm text-ink">
                Signed in as <strong>{customerSession.name || customerSession.email}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-1.5 text-xs text-ink/65 hover:text-danger transition-colors"
            >
              <LogOut size={12} />
              Sign Out
            </button>
          </div>
        )}

        <div className="grid gap-6 lg:gap-12 lg:grid-cols-3">
          {/* Main Form */}
          <div className="lg:col-span-2">
            {currentStep === 1 && (
              <motion.div
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                className="bg-chrome rounded-2xl md:rounded-3xl border border-gold/30 p-4 md:p-8"
              >
                <h2 className="font-serif text-xl md:text-2xl text-ink mb-6 md:mb-8">Delivery Information</h2>
                
                <form onSubmit={handleShippingSubmit} className="space-y-4 md:space-y-6">
                  <div className="grid gap-4 md:gap-6 md:grid-cols-2">
                    <OptimizedInput
                      label="First Name"
                      value={shippingData.firstName}
                      onChange={handleShippingChange('firstName')}
                      required
                      error={errors.firstName}
                    />
                    
                    <OptimizedInput
                      label="Last Name"
                      value={shippingData.lastName}
                      onChange={handleShippingChange('lastName')}
                      required
                      error={errors.lastName}
                    />
                  </div>
                  
                  <div className="grid gap-4 md:gap-6 md:grid-cols-2">
                    <OptimizedInput
                      label="Email Address"
                      type="email"
                      value={shippingData.email}
                      onChange={handleShippingChange('email')}
                      required
                      disabled={!!customerSession}
                      error={errors.email}
                    />
                    
                    <OptimizedInput
                      label="Phone Number"
                      type="tel"
                      value={shippingData.phone}
                      onChange={handleShippingChange('phone')}
                      required
                      placeholder="+234 801 234 5678"
                      error={errors.phone}
                    />
                  </div>

                  <label
                    htmlFor="marketing-opt-in"
                    className="flex cursor-pointer select-none items-start gap-3"
                  >
                    <input
                      id="marketing-opt-in"
                      type="checkbox"
                      checked={marketingOptIn}
                      onChange={(event) => setMarketingOptIn(event.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-ink/45 accent-gold focus:ring-2 focus:ring-gold-ink/30 focus:ring-offset-0"
                    />
                    <span className="text-xs leading-relaxed text-ink/65">
                      Email me new arrivals and price drops. Optional — unsubscribe anytime.
                    </span>
                  </label>

                  <OptimizedInput
                    label="Street Address"
                    value={shippingData.address}
                    onChange={handleShippingChange('address')}
                    required
                    placeholder="123 Main Street, Apartment, suite, etc."
                    error={errors.address}
                  />
                  
                  <div className="grid gap-4 md:gap-6 grid-cols-1 sm:grid-cols-2 md:grid-cols-3">
                    <OptimizedInput
                      label="City"
                      value={shippingData.city}
                      onChange={handleShippingChange('city')}
                      required
                      placeholder="Abuja"
                      error={errors.city}
                    />
                    
                    <OptimizedSelect
                      label="State"
                      value={shippingData.state}
                      onChange={handleShippingChange('state')}
                      required
                      options={NIGERIAN_STATES}
                      placeholder="Select State"
                      error={errors.state}
                    />
                    
                    <OptimizedInput
                      label="Postal Code (optional)"
                      value={shippingData.postalCode}
                      onChange={handleShippingChange('postalCode')}
                      placeholder="100001"
                      error={errors.postalCode}
                    />
                  </div>
                  
                  <button
                    type="submit"
                    className="w-full bg-ink text-on-ink py-3 md:py-4 px-4 text-sm font-medium uppercase tracking-wider hover:bg-gold hover:text-black-dark transition-colors rounded-xl flex items-center justify-center gap-2"
                  >
                    Continue to Review
                    <ArrowRight size={16} />
                  </button>
                </form>
              </motion.div>
            )}

            {currentStep === 2 && (
              <motion.div
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                className="bg-chrome rounded-2xl md:rounded-3xl border border-gold/30 p-4 md:p-8"
              >
                <div className="flex items-center gap-3 mb-6 md:mb-8">
                  <Lock size={18} className="md:w-5 md:h-5 text-success" />
                  <h2 className="font-serif text-xl md:text-2xl text-ink">Review & Pay</h2>
                </div>
                
                <div className="space-y-4 md:space-y-6 mb-6 md:mb-8">
                  {/* Delivery Address */}
                  <div className="border border-gold/30 rounded-xl p-4 md:p-6">
                    <div className="flex items-center justify-between gap-3 mb-3 md:mb-4">
                      <h3 className="font-medium text-ink text-sm md:text-base">Delivery Address</h3>
                      <button
                        type="button"
                        onClick={goToShipping}
                        className="text-xs text-ink/65 hover:text-ink underline underline-offset-4 uppercase tracking-wider"
                      >
                        Edit
                      </button>
                    </div>
                    <div className="text-ink/80 text-sm md:text-base leading-relaxed">
                      <div className="font-medium">{shippingData.firstName} {shippingData.lastName}</div>
                      <div>{shippingData.address}</div>
                      <div>{shippingData.city}, {shippingData.state} {shippingData.postalCode}</div>
                      <div>{shippingData.country}</div>
                      <div className="text-xs md:text-sm mt-1">{shippingData.phone}</div>
                    </div>
                  </div>
                  
                  {/* Payment Method */}
                  <div className="border border-gold/30 rounded-xl p-4 md:p-6">
                    <h3 className="font-medium text-ink mb-3 md:mb-4 text-sm md:text-base">Payment Method</h3>
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 md:w-10 md:h-10 bg-gold/10 rounded-full flex items-center justify-center flex-shrink-0">
                        <CreditCard size={16} className="md:w-5 md:h-5 text-gold-ink" />
                      </div>
                      <div>
                        <p className="font-medium text-ink text-sm md:text-base">Card, bank transfer & OPay — via Bachs</p>
                        <p className="text-xs md:text-sm text-ink/70 mt-1">You&apos;ll complete payment securely in the Bachs window. We never see or store your card details.</p>
                      </div>
                    </div>
                  </div>

                  {/* Payment Summary */}
                  <div className="bg-surface-2/10 rounded-xl md:rounded-2xl border border-gold/30 p-4 md:p-6">
                    <h3 className="font-medium text-ink mb-4 text-sm md:text-base">Payment Summary</h3>
                    <div className="space-y-2 md:space-y-3">
                      <div className="flex justify-between text-ink/70 text-sm md:text-base">
                        <span>Subtotal</span>
                        <span>₦{subtotal.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-ink/70 text-sm md:text-base">
                        <span>Delivery</span>
                        <span>₦{shipping.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-ink/70 text-sm md:text-base">
                        <span>VAT (7.5%)</span>
                        <span>₦{tax.toLocaleString()}</span>
                      </div>
                      <div className="border-t border-gold pt-3">
                        <div className="flex justify-between font-medium text-ink text-base md:text-lg">
                          <span>Total Amount</span>
                          <span>₦{total.toLocaleString()}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                
                <div className="flex flex-col sm:flex-row gap-3 md:gap-4">
                  <button
                    type="button"
                    onClick={goToShipping}
                    className="flex-1 border border-ink text-ink py-3 md:py-4 px-4 text-sm font-medium uppercase tracking-wider hover:bg-gold hover:text-black-dark transition-colors rounded-xl"
                  >
                    Back
                  </button>
                  
                  <button
                    onClick={handleBachsPayment}
                    disabled={loading || paymentProcessing || !isOnline}
                    className="flex-1 bg-ink text-on-ink py-3 md:py-4 px-4 text-sm font-medium uppercase tracking-wider hover:bg-gold hover:text-black-dark transition-colors rounded-xl flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading || paymentProcessing ? (
                      <>
                        <div className="w-4 h-4 border-2 border-on-ink border-t-transparent rounded-full animate-spin"></div>
                        <span className="hidden sm:inline">Processing...</span>
                        <span className="sm:hidden">Processing</span>
                      </>
                    ) : !isOnline ? (
                      <>
                        <WifiOff size={16} />
                        <span className="hidden sm:inline">No Connection</span>
                        <span className="sm:hidden">Offline</span>
                      </>
                    ) : (
                      <>
                        <Lock size={16} />
                        <span>Pay ₦{total.toLocaleString()}</span>
                      </>
                    )}
                  </button>
                </div>
              </motion.div>
            )}
          </div>

          {/* Order Summary Sidebar - Memoized for performance */}
          <div className="lg:col-span-1">
            {/* Mobile Order Summary - Collapsible */}
            <div className="lg:hidden mb-6">
              <div className="bg-chrome rounded-2xl border border-gold/30 p-4">
                <div className="flex justify-between items-center mb-3">
                  <h3 className="font-serif text-lg text-ink">Order Summary</h3>
                  <div className="text-lg font-medium text-ink">
                    ₦{total.toLocaleString()}
                  </div>
                </div>
                <details className="group">
                  <summary className="cursor-pointer text-ink/70 text-sm flex items-center justify-between">
                    <span>View details</span>
                    <span className="group-open:rotate-180 transition-transform">▼</span>
                  </summary>
                  <div className="mt-4 pt-4 border-t border-gold/30">
                    <div className="space-y-3 mb-4">
                      {items.map((item) => (
                        <div key={item.id} className="flex gap-3">
                          <div className="relative w-12 h-12 rounded-lg overflow-hidden bg-surface-2/20 flex-shrink-0">
                            <Image
                              src={item.image}
                              alt={item.name}
                              fill
                              sizes="48px"
                              className="object-cover"
                              loading="lazy"
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h4 className="font-medium text-ink text-sm truncate">{item.name}</h4>
                            <p className="text-ink/70 text-xs">Qty: {item.quantity}</p>
                            <p className="text-ink text-sm font-medium">{item.price}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                    
                    <div className="space-y-2 pt-3 border-t border-gold/30">
                      <div className="flex justify-between text-ink/70 text-sm">
                        <span>Subtotal</span>
                        <span>₦{subtotal.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-ink/70 text-sm">
                        <span>Shipping</span>
                        <span>₦{shipping.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-ink/70 text-sm">
                        <span>VAT (7.5%)</span>
                        <span>₦{tax.toLocaleString()}</span>
                      </div>
                    </div>
                  </div>
                </details>
              </div>
            </div>

            {/* Desktop Order Summary - Always visible */}
            <div className="hidden lg:block bg-chrome rounded-3xl border border-gold/30 p-8 sticky top-32">
              <h3 className="font-serif text-xl text-ink mb-6">Your Bag</h3>
              
              <div className="space-y-4 mb-6">
                {items.map((item) => (
                  <div key={item.id} className="flex gap-4">
                    <div className="relative w-16 h-16 rounded-xl overflow-hidden bg-surface-2/20">
                      <Image
                        src={item.image}
                        alt={item.name}
                        fill
                        sizes="64px"
                        className="object-cover"
                        loading="lazy"
                      />
                    </div>
                    <div className="flex-1">
                      <h4 className="font-medium text-ink text-sm">{item.name}</h4>
                      <p className="text-ink/70 text-xs">Qty: {item.quantity}</p>
                      <p className="text-ink text-sm font-medium">{item.price}</p>
                    </div>
                  </div>
                ))}
              </div>
              
              <div className="space-y-3 mb-6 pt-6 border-t border-gold/30">
                <div className="flex justify-between text-ink/70">
                  <span>Subtotal</span>
                  <span>₦{subtotal.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-ink/70">
                  <span>Shipping</span>
                  <span>₦{shipping.toLocaleString()}</span>
                </div>
                <div className="flex justify-between text-ink/70">
                  <span>VAT (7.5%)</span>
                  <span>₦{tax.toLocaleString()}</span>
                </div>
                <div className="border-t border-gold pt-3">
                  <div className="flex justify-between font-medium text-ink text-lg">
                    <span>Total</span>
                    <span>₦{total.toLocaleString()}</span>
                  </div>
                </div>
              </div>
              
              <div className="text-xs text-ink/60 text-center">
                <Lock size={12} className="inline mr-1" />
                Protected by secure SSL encryption
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
