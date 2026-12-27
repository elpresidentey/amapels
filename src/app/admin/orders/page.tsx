'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  AlertTriangle,
  CheckCircle,
  Clock,
  Copy,
  Eye,
  Package,
  Printer,
  RefreshCw,
  Search,
  Truck,
  X,
} from 'lucide-react'
import { getAdminAuthHeaders } from '@/lib/admin-api'
import Toast from '@/components/Toast'
import { formatNaira } from '@/lib/pricing'
import { formatEtaLabel } from '@/lib/delivery'

interface TimelineEntry {
  status: string
  at: string
  note?: string | null
}

interface PaymentEvent {
  id: string
  eventId: string | null
  eventType: string
  outcome: string | null
  amount: number | null
  currency: string | null
  lastError: string | null
  receivedAt: string
  processedAt: string | null
}

interface AdminOrder {
  _id: string
  id: string
  orderNumber?: string
  trackingNumber?: string | null
  estimatedDelivery?: string | null
  customerName: string
  customerEmail: string
  customerPhone: string
  items: Array<{ productId: string; name: string; price: number; quantity: number; image: string }>
  shippingAddress: {
    street: string
    city?: string
    area?: string
    landmark?: string
    state: string
    postalCode?: string
    country: string
  }
  paymentReference: string
  paymentStatus: string
  status: string
  subtotal: number
  shippingCost: number
  discountTotal?: number
  tax: number
  total: number
  createdAt: string
  updatedAt: string
  recipientName?: string | null
  recipientPhone?: string | null
  giftNote?: string | null
  deliveryZoneId?: string | null
  deliveryZoneName?: string | null
  deliveryOption?: string | null
  deliveryOptionLabel?: string | null
  deliveryEtaMinDays?: number | null
  deliveryEtaMaxDays?: number | null
  deliveryEtaLabel?: string | null
  deliveryArea?: string | null
  deliveryLandmark?: string | null
  timeline?: TimelineEntry[]
}

const FULFILMENT_STATUSES = ['pending', 'packed', 'shipped', 'delivered', 'cancelled'] as const
const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'abandoned'] as const

const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800',
  packed: 'bg-blue-100 text-blue-800',
  shipped: 'bg-violet-100 text-violet-800',
  delivered: 'bg-green-100 text-green-800',
  cancelled: 'bg-red-100 text-red-800',
}

const PAYMENT_COLORS: Record<string, string> = {
  paid: 'bg-green-100 text-green-800',
  pending: 'bg-amber-100 text-amber-800',
  failed: 'bg-red-100 text-red-800',
  abandoned: 'bg-black/8 text-black/55',
}

const STATUS_ICONS: Record<string, typeof Clock> = {
  pending: Clock,
  packed: Package,
  shipped: Truck,
  delivered: CheckCircle,
  cancelled: X,
}

const NEXT_STATUS: Record<string, { status: string; label: string } | null> = {
  pending: { status: 'packed', label: 'Mark as packed' },
  packed: { status: 'shipped', label: 'Mark as shipped' },
  shipped: { status: 'delivered', label: 'Mark as delivered' },
  delivered: null,
  cancelled: null,
}

function capitalise(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

export default function AdminOrdersPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [selectedOrder, setSelectedOrder] = useState<AdminOrder | null>(null)
  const [paymentEvents, setPaymentEvents] = useState<PaymentEvent[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  const [showModal, setShowModal] = useState(false)
  const [showToast, setShowToast] = useState(false)
  const [toastMessage, setToastMessage] = useState('')
  const [toastType, setToastType] = useState<'success' | 'error'>('success')
  const [statusFilter, setStatusFilter] = useState('all')
  const [paymentFilter, setPaymentFilter] = useState('all')
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [trackingInput, setTrackingInput] = useState('')
  const [deliveryInput, setDeliveryInput] = useState('')
  const [noteInput, setNoteInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [sweeping, setSweeping] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)

  const showMessage = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToastMessage(message)
    setToastType(type)
    setShowToast(true)
  }, [])

  const fetchOrders = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      try {
        const params = new URLSearchParams()
        if (statusFilter !== 'all') params.set('status', statusFilter)
        if (paymentFilter !== 'all') params.set('paymentStatus', paymentFilter)
        if (searchQuery.trim()) params.set('search', searchQuery.trim())
        const query = params.toString()
        const response = await fetch(`/api/orders${query ? `?${query}` : ''}`, {
          headers: getAdminAuthHeaders(),
          cache: 'no-store',
        })
        if (response.status === 401) {
          router.push('/admin/login')
          return
        }
        const result = await response.json().catch(() => ({}))
        if (!response.ok || !Array.isArray(result.orders)) {
          throw new Error(result?.error || 'Failed to fetch orders')
        }
        setOrders(result.orders)
      } catch (error) {
        console.error('Error fetching orders:', error)
        showMessage(error instanceof Error ? error.message : 'Failed to load orders', 'error')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [paymentFilter, router, searchQuery, showMessage, statusFilter]
  )

  useEffect(() => {
    const timeout = window.setTimeout(() => setSearchQuery(searchInput), 300)
    return () => window.clearTimeout(timeout)
  }, [searchInput])

  useEffect(() => {
    void fetchOrders()
  }, [fetchOrders])

  const syncInputs = (order: AdminOrder) => {
    setTrackingInput(order.trackingNumber || '')
    setDeliveryInput(order.estimatedDelivery || '')
    setNoteInput('')
    setModalError(null)
  }

  const openOrder = async (order: AdminOrder) => {
    setSelectedOrder(order)
    syncInputs(order)
    setPaymentEvents([])
    setShowModal(true)
    setDetailLoading(true)
    try {
      const response = await fetch(`/api/orders/${order._id}`, {
        headers: getAdminAuthHeaders(),
        cache: 'no-store',
      })
      const result = await response.json().catch(() => ({}))
      if (response.ok && result.order) {
        setSelectedOrder(result.order)
        setPaymentEvents(Array.isArray(result.paymentEvents) ? result.paymentEvents : [])
        setTrackingInput(result.order.trackingNumber || '')
        setDeliveryInput(result.order.estimatedDelivery || '')
      }
    } catch (error) {
      console.error('Could not load order detail:', error)
    } finally {
      setDetailLoading(false)
    }
  }

  const closeModal = () => {
    if (saving) return
    setShowModal(false)
    setSelectedOrder(null)
    setPaymentEvents([])
    setModalError(null)
  }

  const updateOrder = async (newStatus: string | null, includeNote = false) => {
    if (!selectedOrder || saving) return
    setModalError(null)
    setSaving(true)
    try {
      const body: Record<string, any> = { status: newStatus || selectedOrder.status }
      if (trackingInput.trim()) body.trackingNumber = trackingInput.trim()
      if (deliveryInput.trim()) body.estimatedDelivery = deliveryInput.trim()
      if (includeNote && noteInput.trim()) body.note = noteInput.trim()

      const response = await fetch(`/api/orders/${selectedOrder._id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify(body),
      })
      if (response.status === 401) {
        router.push('/admin/login')
        return
      }
      const result = await response.json().catch(() => ({}))
      if (!response.ok || !result.success) {
        const message =
          result?.code === 'ORDER_NOT_PAID'
            ? 'This order has not been paid yet, so it cannot be marked packed, shipped or delivered.'
            : result?.code === 'ORDER_FINAL'
              ? result.error || 'This order is in a final state and can no longer be changed.'
              : result?.error || 'Failed to update order'
        setModalError(message)
        showMessage(message, 'error')
        return
      }

      const updated = result.order as AdminOrder
      setSelectedOrder(updated)
      setTrackingInput(updated.trackingNumber || '')
      setDeliveryInput(updated.estimatedDelivery || '')
      setNoteInput('')
      const savedMessage =
        newStatus && newStatus !== selectedOrder.status
          ? `Order marked ${newStatus}`
          : 'Order details saved'
      showMessage(
        result.statusEmailSent
          ? `${savedMessage} — customer notified by email`
          : savedMessage
      )
      await fetchOrders(true)
      try {
        const detail = await fetch(`/api/orders/${selectedOrder._id}`, {
          headers: getAdminAuthHeaders(),
          cache: 'no-store',
        }).then((res) => res.json())
        if (detail?.order) {
          setSelectedOrder(detail.order)
          setPaymentEvents(Array.isArray(detail.paymentEvents) ? detail.paymentEvents : [])
        }
      } catch {
        // The list refresh already reflects the saved change.
      }
    } catch (error) {
      console.error('Error updating order:', error)
      const message = error instanceof Error ? error.message : 'Failed to update order'
      setModalError(message)
      showMessage(message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const sweepStaleOrders = async () => {
    if (sweeping) return
    setSweeping(true)
    try {
      const response = await fetch('/api/cron/sweep-orders', {
        method: 'POST',
        headers: getAdminAuthHeaders(),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result?.error || 'Could not sweep stale pending orders')
      showMessage(
        result.swept > 0
          ? `Marked ${result.swept} stale pending order${result.swept === 1 ? '' : 's'} as abandoned.`
          : 'No stale pending orders to sweep.'
      )
      await fetchOrders(true)
    } catch (error) {
      showMessage(error instanceof Error ? error.message : 'Could not sweep stale pending orders', 'error')
    } finally {
      setSweeping(false)
    }
  }

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text)
    showMessage('Copied to clipboard')
  }

  const formatDate = (dateString: string) =>
    new Date(dateString).toLocaleDateString('en-NG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white pb-16 pt-24">
        <div className="text-center">
          <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-black border-t-transparent" />
          <p className="text-black/70">Loading orders...</p>
        </div>
      </div>
    )
  }

  const nextAction = selectedOrder ? NEXT_STATUS[selectedOrder.status] || null : null
  const isFinal = selectedOrder?.status === 'delivered' || selectedOrder?.status === 'cancelled'
  const isPaid = selectedOrder?.paymentStatus === 'paid'
  const area = selectedOrder?.deliveryArea || selectedOrder?.shippingAddress?.area || selectedOrder?.shippingAddress?.city || ''
  const landmark = selectedOrder?.deliveryLandmark || selectedOrder?.shippingAddress?.landmark || ''

  return (
    <div className="min-h-screen bg-white px-0 pb-16 pt-8 sm:pt-12">
      <Toast message={toastMessage} type={toastType} isVisible={showToast} onClose={() => setShowToast(false)} />

      <div className="section-shell mx-auto max-w-7xl">
        <div className="mb-6 flex flex-col gap-4 md:mb-8 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="font-serif text-2xl text-black-dark sm:text-3xl md:text-4xl">Order Management</h1>
            <p className="mt-2 text-sm text-black/55">
              Payments are confirmed only by Bachs. Mark orders packed, shipped or delivered after payment is verified.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-black/40"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search order, name, email, phone"
                aria-label="Search orders"
                className="w-56 rounded-xl border border-gold bg-white py-2.5 pl-8 pr-3 text-sm text-black-dark outline-none placeholder:text-black/40 focus:ring-2 focus:ring-gold/30"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              aria-label="Filter by fulfilment status"
              className="rounded-xl border border-gold bg-white px-3.5 py-2.5 text-sm text-black-dark outline-none focus:ring-2 focus:ring-gold/30"
            >
              <option value="all">All fulfilment statuses</option>
              {FULFILMENT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {capitalise(status)}
                </option>
              ))}
            </select>
            <select
              value={paymentFilter}
              onChange={(event) => setPaymentFilter(event.target.value)}
              aria-label="Filter by payment status"
              className="rounded-xl border border-gold bg-white px-3.5 py-2.5 text-sm text-black-dark outline-none focus:ring-2 focus:ring-gold/30"
            >
              <option value="all">All payment statuses</option>
              {PAYMENT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {capitalise(status)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void fetchOrders(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-gold/40 px-3.5 py-2.5 text-xs font-medium text-black-dark transition-colors hover:bg-gold/10"
            >
              <RefreshCw size={14} /> Refresh
            </button>
            <button
              type="button"
              onClick={() => void sweepStaleOrders()}
              disabled={sweeping}
              className="inline-flex items-center gap-2 rounded-xl border border-gold/40 px-3.5 py-2.5 text-xs font-medium text-black-dark transition-colors hover:bg-gold/10 disabled:opacity-50"
            >
              {sweeping ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black border-t-transparent" />
              ) : (
                <Clock size={14} />
              )}
              Sweep stale pending
            </button>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-gold/40 bg-white md:rounded-3xl">
          {/* Mobile */}
          <div className="block md:hidden">
            <div className="space-y-4 p-4">
              {orders.map((order) => {
                const StatusIcon = STATUS_ICONS[order.status] || Clock
                return (
                  <div key={order._id} className="rounded-xl border border-gold/20 p-4">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="mb-1 font-mono text-xs text-black/60">
                          #{order.orderNumber || order._id.slice(-8)}
                        </p>
                        <h3 className="mb-1 truncate text-sm font-medium text-black-dark">{order.customerName}</h3>
                        <p className="mb-2 text-xs text-black/70">{formatDate(order.createdAt)}</p>
                      </div>
                      <div className="flex flex-col items-end gap-1.5">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium ${STATUS_COLORS[order.status] || 'bg-black/8 text-black/55'}`}>
                          <StatusIcon size={11} /> {order.status}
                        </span>
                        <span className={`rounded-full px-2 py-1 text-[11px] font-medium ${PAYMENT_COLORS[order.paymentStatus] || 'bg-black/8 text-black/55'}`}>
                          {order.paymentStatus}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-gold/20 pt-3">
                      <div>
                        <p className="text-sm font-medium text-black-dark">{formatNaira(order.total)}</p>
                        <p className="text-[11px] text-black/50">
                          {order.deliveryOptionLabel || order.deliveryOption || 'Delivery'} · {order.deliveryZoneName || 'Zone'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Link
                          href={`/admin/orders/${order._id}/packing-slip`}
                          target="_blank"
                          className="rounded-lg p-2.5 text-black/55 hover:bg-black/5 hover:text-black-dark"
                          aria-label="Open packing slip"
                        >
                          <Printer size={16} />
                        </Link>
                        <button
                          type="button"
                          onClick={() => void openOrder(order)}
                          className="rounded-lg p-2.5 text-blue-600 hover:bg-blue-50"
                          aria-label="View order"
                        >
                          <Eye size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
              {orders.length === 0 && <div className="py-8 text-center text-black/70">No orders found.</div>}
            </div>
          </div>

          {/* Desktop */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full">
              <thead className="bg-black/[0.03]">
                <tr className="text-left text-xs uppercase tracking-wider text-black/55">
                  <th className="px-5 py-4 font-medium">Order</th>
                  <th className="px-5 py-4 font-medium">Customer</th>
                  <th className="px-5 py-4 font-medium">Payment</th>
                  <th className="px-5 py-4 font-medium">Fulfilment</th>
                  <th className="px-5 py-4 font-medium">Delivery</th>
                  <th className="px-5 py-4 font-medium">Total</th>
                  <th className="px-5 py-4 font-medium">Date</th>
                  <th className="px-5 py-4 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => {
                  const StatusIcon = STATUS_ICONS[order.status] || Clock
                  return (
                    <tr key={order._id} className="border-b border-gold/20 align-top">
                      <td className="px-5 py-4">
                        <div className="font-mono text-xs text-black-dark">#{order.orderNumber || order._id.slice(-8)}</div>
                        <div className="text-xs text-black/60">
                          {order.items.length} item{order.items.length !== 1 ? 's' : ''}
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        <div className="text-sm font-medium text-black-dark">{order.customerName}</div>
                        <div className="text-xs text-black/60">{order.customerEmail}</div>
                        {order.recipientName && (
                          <div className="mt-1 text-[11px] text-gold-dark">Gift for {order.recipientName}</div>
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-medium ${PAYMENT_COLORS[order.paymentStatus] || 'bg-black/8 text-black/55'}`}>
                          {order.paymentStatus}
                        </span>
                        {order.paymentReference && (
                          <div className="mt-1 font-mono text-[10px] text-black/45">{order.paymentReference}</div>
                        )}
                      </td>
                      <td className="px-5 py-4">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${STATUS_COLORS[order.status] || 'bg-black/8 text-black/55'}`}>
                          <StatusIcon size={11} /> {order.status}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-xs text-black/65">
                        <div>{order.deliveryOptionLabel || order.deliveryOption || '—'}</div>
                        <div className="text-black/45">{order.deliveryZoneName || 'No zone'}</div>
                      </td>
                      <td className="px-5 py-4 text-sm font-medium text-black-dark">{formatNaira(order.total)}</td>
                      <td className="px-5 py-4 text-xs text-black/65">{formatDate(order.createdAt)}</td>
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void openOrder(order)}
                            className="rounded-lg p-2 text-blue-600 transition-colors hover:bg-blue-50"
                            aria-label="View order"
                            title="View order"
                          >
                            <Eye size={16} />
                          </button>
                          <Link
                            href={`/admin/orders/${order._id}/packing-slip`}
                            target="_blank"
                            className="rounded-lg p-2 text-black/55 transition-colors hover:bg-black/5 hover:text-black-dark"
                            aria-label="Open packing slip"
                            title="Packing slip (no prices)"
                          >
                            <Printer size={16} />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {orders.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-6 py-12 text-center text-black/70">
                      No orders found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Order modal */}
      {showModal && selectedOrder && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="order-modal-title"
        >
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-gold/30 bg-white sm:rounded-3xl">
            <div className="flex items-center justify-between gap-3 border-b border-gold/20 p-4 sm:p-6">
              <div className="min-w-0">
                <h2 id="order-modal-title" className="font-serif text-xl text-black-dark sm:text-2xl">
                  Order Details
                </h2>
                <p className="mt-1 font-mono text-xs text-black/60">
                  #{selectedOrder.orderNumber || selectedOrder._id.slice(-8)} · {formatDate(selectedOrder.createdAt)}
                </p>
              </div>
              <div className="flex flex-shrink-0 items-center gap-1">
                <Link
                  href={`/admin/orders/${selectedOrder._id}/packing-slip`}
                  target="_blank"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gold/40 px-3 py-2 text-xs font-medium text-black-dark transition-colors hover:bg-gold/10"
                  title="Packing slip without prices"
                >
                  <Printer size={14} /> <span className="hidden sm:inline">Packing slip</span>
                </Link>
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-lg p-2 text-black/70 transition-colors hover:bg-black/5 hover:text-black-dark"
                  aria-label="Close order details"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="max-h-[calc(92vh-84px)] flex-1 space-y-6 overflow-y-auto p-4 sm:p-6">
              {detailLoading && (
                <div className="flex items-center gap-2 text-xs text-black/55">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black border-t-transparent" />
                  Loading payment events and timeline…
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <h3 className="mb-2 text-sm font-medium text-black-dark">Customer</h3>
                  <div className="space-y-1 rounded-xl bg-black/[0.035] p-4 text-sm">
                    <p><span className="text-black/55">Name:</span> {selectedOrder.customerName}</p>
                    <p className="break-all"><span className="text-black/55">Email:</span> {selectedOrder.customerEmail}</p>
                    <p><span className="text-black/55">Phone:</span> {selectedOrder.customerPhone}</p>
                  </div>
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-medium text-black-dark">
                    {selectedOrder.recipientName ? 'Gift delivery address' : 'Delivery address'}
                  </h3>
                  <div className="rounded-xl bg-black/[0.035] p-4 text-sm leading-relaxed">
                    <p>{selectedOrder.shippingAddress.street}</p>
                    <p>
                      {area}
                      {selectedOrder.shippingAddress.postalCode ? ` ${selectedOrder.shippingAddress.postalCode}` : ''},{' '}
                      {selectedOrder.shippingAddress.state}
                    </p>
                    {landmark && <p className="text-black/60">Landmark: {landmark}</p>}
                    <p>{selectedOrder.shippingAddress.country}</p>
                  </div>
                </div>
              </div>

              {(selectedOrder.deliveryOptionLabel || selectedOrder.deliveryZoneName || selectedOrder.recipientName) && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <h3 className="mb-2 text-sm font-medium text-black-dark">Delivery method</h3>
                    <div className="rounded-xl bg-black/[0.035] p-4 text-sm">
                      <p className="font-medium">{selectedOrder.deliveryOptionLabel || selectedOrder.deliveryOption || '—'}</p>
                      <p className="text-black/60">
                        {selectedOrder.deliveryZoneName ? `${selectedOrder.deliveryZoneName} zone` : 'Zone not recorded'}
                        {selectedOrder.deliveryEtaLabel
                          ? ` · ${selectedOrder.deliveryEtaLabel}`
                          : selectedOrder.deliveryEtaMinDays != null && selectedOrder.deliveryEtaMaxDays != null
                            ? ` · ${formatEtaLabel(selectedOrder.deliveryEtaMinDays, selectedOrder.deliveryEtaMaxDays)}`
                            : ''}
                      </p>
                      {selectedOrder.estimatedDelivery && (
                        <p className="mt-1 text-xs text-black/55">Estimated delivery: {selectedOrder.estimatedDelivery}</p>
                      )}
                    </div>
                  </div>
                  {selectedOrder.recipientName && (
                    <div>
                      <h3 className="mb-2 text-sm font-medium text-black-dark">Gift recipient</h3>
                      <div className="rounded-xl bg-gold/10 p-4 text-sm">
                        <p className="font-medium">{selectedOrder.recipientName}</p>
                        {selectedOrder.recipientPhone && <p className="text-black/65">{selectedOrder.recipientPhone}</p>}
                        {selectedOrder.giftNote && (
                          <p className="mt-2 whitespace-pre-line border-l-2 border-gold/50 pl-3 text-xs italic text-black/70">
                            “{selectedOrder.giftNote}”
                          </p>
                        )}
                        <p className="mt-2 text-[11px] text-black/50">Packing slip excludes prices.</p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div>
                <h3 className="mb-2 text-sm font-medium text-black-dark">Items</h3>
                <div className="space-y-2">
                  {selectedOrder.items.map((item, index) => (
                    <div key={index} className="flex items-center gap-3 rounded-xl bg-black/[0.035] p-3">
                      <div className="h-11 w-11 flex-shrink-0 overflow-hidden rounded-lg bg-black/5">
                        {item.image && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.image} alt={item.name} className="h-full w-full object-cover" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{item.name}</p>
                        <p className="text-xs text-black/60">Qty {item.quantity} × {formatNaira(item.price)}</p>
                      </div>
                      <p className="text-sm font-medium">{formatNaira(item.price * item.quantity)}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <h3 className="mb-2 text-sm font-medium text-black-dark">Payment summary</h3>
                  <div className="space-y-1.5 rounded-xl bg-black/[0.035] p-4 text-sm">
                    <div className="flex justify-between"><span className="text-black/60">Subtotal</span><span>{formatNaira(selectedOrder.subtotal)}</span></div>
                    {Number(selectedOrder.discountTotal) > 0 && (
                      <div className="flex justify-between"><span className="text-black/60">Discount</span><span>−{formatNaira(Number(selectedOrder.discountTotal))}</span></div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-black/60">Delivery{selectedOrder.deliveryOptionLabel ? ` — ${selectedOrder.deliveryOptionLabel}` : ''}</span>
                      <span>{formatNaira(selectedOrder.shippingCost)}</span>
                    </div>
                    {selectedOrder.tax > 0 && (
                      <div className="flex justify-between"><span className="text-black/60">VAT (7.5%)</span><span>{formatNaira(selectedOrder.tax)}</span></div>
                    )}
                    <div className="mt-1 flex justify-between border-t border-gold/30 pt-2 font-medium"><span>Total</span><span>{formatNaira(selectedOrder.total)}</span></div>
                  </div>
                </div>
                <div>
                  <h3 className="mb-2 text-sm font-medium text-black-dark">Payment</h3>
                  <div className="space-y-2 rounded-xl bg-black/[0.035] p-4 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-black/60">Status</span>
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${PAYMENT_COLORS[selectedOrder.paymentStatus] || 'bg-black/8 text-black/55'}`}>
                        {selectedOrder.paymentStatus}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-black/60">Reference</span>
                      <span className="break-all text-right font-mono text-xs">{selectedOrder.paymentReference || 'N/A'}</span>
                    </div>
                    {selectedOrder.paymentReference && (
                      <button
                        type="button"
                        onClick={() => copyToClipboard(selectedOrder.paymentReference)}
                        className="inline-flex items-center gap-1.5 text-xs text-black/55 hover:text-black-dark"
                      >
                        <Copy size={12} /> Copy reference
                      </button>
                    )}
                    <p className="text-[11px] leading-relaxed text-black/45">
                      Payment status is set only by Bachs verification or signed webhooks and cannot be edited here.
                    </p>
                  </div>
                </div>
              </div>

              {paymentEvents.length > 0 && (
                <details className="rounded-xl border border-gold/25 bg-black/[0.02] p-4">
                  <summary className="cursor-pointer text-sm font-medium text-black-dark">
                    Payment events ({paymentEvents.length})
                  </summary>
                  <div className="mt-3 space-y-2">
                    {paymentEvents.map((event) => (
                      <div key={event.id} className="rounded-lg bg-white p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">{event.eventType}</span>
                          <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[10px]">{event.outcome || 'pending'}</span>
                        </div>
                        <p className="mt-1 text-black/55">
                          {event.amount != null ? `${event.currency || 'NGN'} ${Number(event.amount).toLocaleString()} · ` : ''}
                          {formatDate(event.receivedAt)}
                          {event.processedAt ? ' · processed' : ' · not processed'}
                        </p>
                        {event.lastError && <p className="mt-1 text-red-700">{event.lastError}</p>}
                      </div>
                    ))}
                  </div>
                </details>
              )}

              <div>
                <h3 className="mb-2 text-sm font-medium text-black-dark">Fulfilment</h3>
                <div className="space-y-4 rounded-xl border border-gold/25 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    {FULFILMENT_STATUSES.map((status) => (
                      <span
                        key={status}
                        className={`rounded-full px-3 py-1 text-[11px] font-medium ${
                          selectedOrder.status === status
                            ? STATUS_COLORS[status]
                            : 'bg-black/[0.04] text-black/40'
                        }`}
                      >
                        {capitalise(status)}
                      </span>
                    ))}
                  </div>

                  {modalError && (
                    <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                      <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" /> {modalError}
                    </div>
                  )}

                  {!isFinal && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block text-[11px] text-black/60">Tracking number</span>
                        <input
                          type="text"
                          value={trackingInput}
                          onChange={(event) => setTrackingInput(event.target.value)}
                          placeholder="e.g. TRK-12345678"
                          className="w-full rounded-lg border border-gold/30 px-3 py-2 text-sm outline-none focus:border-black focus:ring-2 focus:ring-black/10"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] text-black/60">Estimated delivery</span>
                        <input
                          type="text"
                          value={deliveryInput}
                          onChange={(event) => setDeliveryInput(event.target.value)}
                          placeholder={selectedOrder.deliveryEtaLabel || 'e.g. 2–4 days or a date'}
                          className="w-full rounded-lg border border-gold/30 px-3 py-2 text-sm outline-none focus:border-black focus:ring-2 focus:ring-black/10"
                        />
                      </label>
                    </div>
                  )}

                  {!isFinal && (
                    <label className="block">
                      <span className="mb-1 block text-[11px] text-black/60">Timeline note (optional)</span>
                      <input
                        type="text"
                        value={noteInput}
                        onChange={(event) => setNoteInput(event.target.value)}
                        placeholder="e.g. Dispatched with GIG Logistics, Abuja hub"
                        maxLength={240}
                        className="w-full rounded-lg border border-gold/30 px-3 py-2 text-sm outline-none focus:border-black focus:ring-2 focus:ring-black/10"
                      />
                    </label>
                  )}

                  {isFinal ? (
                    <p className="text-xs text-black/55">
                      This order is {selectedOrder.status} and can no longer be changed.
                    </p>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {nextAction && (
                        <button
                          type="button"
                          onClick={() => void updateOrder(nextAction.status, true)}
                          disabled={saving || !isPaid}
                          title={!isPaid ? 'Only paid orders can be fulfilled' : undefined}
                          className="inline-flex items-center gap-2 rounded-xl bg-black px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-gold hover:text-black-dark disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {saving ? (
                            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                          ) : (
                            <StatusIconFor status={nextAction.status} />
                          )}
                          {nextAction.label}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void updateOrder(null, true)}
                        disabled={saving}
                        className="rounded-xl border border-black/15 px-4 py-2.5 text-xs font-medium text-black-dark transition-colors hover:border-black/35 disabled:opacity-40"
                      >
                        Save tracking &amp; note
                      </button>
                      {selectedOrder.status !== 'cancelled' && (
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm('Cancel this order? Cancelled orders cannot be reopened.')) {
                              void updateOrder('cancelled', true)
                            }
                          }}
                          disabled={saving}
                          className="rounded-xl border border-red-200 px-4 py-2.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-50 disabled:opacity-40"
                        >
                          Cancel order
                        </button>
                      )}
                    </div>
                  )}

                  {!isFinal && !isPaid && (
                    <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
                      <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
                      Payment is {selectedOrder.paymentStatus}. Packed, shipped and delivered require a paid order; cancelling is still allowed.
                    </p>
                  )}

                  {selectedOrder.timeline && selectedOrder.timeline.length > 0 && (
                    <div className="border-t border-gold/20 pt-3">
                      <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-black/50">Timeline</p>
                      <ol className="space-y-2">
                        {[...selectedOrder.timeline].reverse().map((entry, index) => (
                          <li key={`${entry.at}-${index}`} className="text-xs text-black/65">
                            <span className="font-medium text-black-dark">{capitalise(entry.status)}</span>
                            {entry.note ? ` — ${entry.note}` : ''}
                            <span className="block text-[10px] text-black/40">{formatDate(entry.at)}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function StatusIconFor({ status }: { status: string }) {
  const Icon = STATUS_ICONS[status] || Clock
  return <Icon size={13} />
}
