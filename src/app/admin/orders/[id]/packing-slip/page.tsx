'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Gift, MapPin, Printer, Truck } from 'lucide-react'
import { getAdminAuthHeaders } from '@/lib/admin-api'
import { formatEtaLabel } from '@/lib/delivery'

interface PackingSlipOrder {
  orderNumber?: string
  createdAt: string
  customerName: string
  customerPhone?: string
  items: Array<{ name: string; quantity: number; image?: string }>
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
  deliveryOptionLabel?: string | null
  deliveryEtaMinDays?: number | null
  deliveryEtaMaxDays?: number | null
  deliveryEtaLabel?: string | null
  estimatedDelivery?: string | null
  deliveryArea?: string | null
  deliveryLandmark?: string | null
}

export default function PackingSlipPage() {
  const params = useParams<{ id: string }>()
  const id = params?.id
  const [order, setOrder] = useState<PackingSlipOrder | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    let cancelled = false
    const load = async () => {
      try {
        const response = await fetch(`/api/orders/${id}`, {
          headers: getAdminAuthHeaders(),
          cache: 'no-store',
        })
        const result = await response.json().catch(() => ({}))
        if (!response.ok || !result.order) {
          throw new Error(result?.error || 'Could not load this order')
        }
        if (!cancelled) setOrder(result.order as PackingSlipOrder)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load this order')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [id])

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center bg-white">
        <div className="text-center">
          <div className="mx-auto mb-3 h-7 w-7 animate-spin rounded-full border-2 border-black border-t-transparent" />
          <p className="text-sm text-black/60">Preparing packing slip…</p>
        </div>
      </div>
    )
  }

  if (error || !order) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <h1 className="mb-2 font-serif text-2xl text-black-dark">Packing slip unavailable</h1>
        <p className="mb-6 text-sm text-black/60">{error || 'We could not find this order.'}</p>
        <Link
          href="/admin/orders"
          className="inline-flex items-center gap-2 rounded-xl bg-black px-5 py-3 text-xs font-medium text-white"
        >
          <ArrowLeft size={14} /> Back to orders
        </Link>
      </div>
    )
  }

  const area =
    order.deliveryArea || order.shippingAddress?.area || order.shippingAddress?.city || ''
  const landmark = order.deliveryLandmark || order.shippingAddress?.landmark || ''
  const etaLabel =
    order.deliveryEtaLabel ||
    (order.deliveryEtaMinDays != null && order.deliveryEtaMaxDays != null
      ? formatEtaLabel(order.deliveryEtaMinDays, order.deliveryEtaMaxDays)
      : null) ||
    order.estimatedDelivery ||
    null
  const itemCount = order.items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)
  const orderDate = new Date(order.createdAt).toLocaleDateString('en-NG', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })

  return (
    <div className="min-h-screen bg-white px-0 py-6 sm:py-10 print:py-0">
      <div className="mx-auto max-w-2xl px-4 sm:px-6 print:max-w-none print:px-0">
        <div className="mb-5 flex items-center justify-between gap-3 print:hidden">
          <Link
            href="/admin/orders"
            className="inline-flex items-center gap-2 text-xs font-medium text-black/60 transition-colors hover:text-black-dark"
          >
            <ArrowLeft size={14} /> Back to orders
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-xl bg-black px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-gold hover:text-black-dark"
          >
            <Printer size={14} /> Print packing slip
          </button>
        </div>

        <article className="border border-gold/30 bg-white p-6 shadow-[0_18px_50px_-35px_rgba(0,0,0,0.35)] sm:p-10 print:border-0 print:p-0 print:shadow-none">
          <header className="flex flex-col gap-4 border-b border-black/10 pb-6 sm:flex-row sm:items-start sm:justify-between">
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/brand/wordmark-ink.png"
                alt="AMAPELS"
                className="h-8 w-auto"
              />
              <p className="mt-2 text-[10px] uppercase tracking-[0.22em] text-black/45">
                Nigerian Artistry, Global Elegance
              </p>
            </div>
            <div className="sm:text-right">
              <p className="text-[10px] font-medium uppercase tracking-[0.24em] text-gold-dark">
                Packing Slip
              </p>
              <p className="mt-1 font-mono text-sm text-black-dark">
                #{order.orderNumber || '—'}
              </p>
              <p className="text-xs text-black/55">{orderDate}</p>
            </div>
          </header>

          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <section>
              <h2 className="mb-2 flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.2em] text-black/50">
                <MapPin size={12} /> Deliver to
              </h2>
              <div className="rounded-xl bg-black/[0.03] p-4 text-sm leading-relaxed text-black-dark">
                {order.recipientName ? (
                  <p className="font-medium">
                    {order.recipientName}
                    {order.recipientPhone ? <span className="block text-xs font-normal text-black/60">{order.recipientPhone}</span> : null}
                  </p>
                ) : (
                  <p className="font-medium">{order.customerName}</p>
                )}
                <p className="mt-2">{order.shippingAddress.street}</p>
                <p>
                  {area}
                  {order.shippingAddress.postalCode ? ` ${order.shippingAddress.postalCode}` : ''},{' '}
                  {order.shippingAddress.state}
                </p>
                {landmark && <p className="text-black/60">Landmark: {landmark}</p>}
                <p>{order.shippingAddress.country}</p>
              </div>
            </section>

            <section>
              <h2 className="mb-2 flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.2em] text-black/50">
                <Truck size={12} /> Delivery method
              </h2>
              <div className="rounded-xl bg-black/[0.03] p-4 text-sm leading-relaxed text-black-dark">
                <p className="font-medium">
                  {order.deliveryOptionLabel || 'Standard Delivery'}
                </p>
                {order.deliveryZoneName && (
                  <p className="text-black/60">{order.deliveryZoneName} zone</p>
                )}
                {etaLabel && <p className="text-black/60">Estimated delivery: {etaLabel}</p>}
                {order.recipientName && (
                  <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-gold/15 px-2.5 py-1 text-[11px] font-medium text-gold-dark">
                    <Gift size={12} /> Gift order
                  </p>
                )}
              </div>
            </section>
          </div>

          {order.recipientName && order.giftNote && (
            <section className="mt-5 rounded-xl border-l-4 border-gold bg-gold/5 p-4">
              <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.2em] text-gold-dark">
                Gift note for {order.recipientName}
              </p>
              <p className="whitespace-pre-line text-sm italic leading-relaxed text-black-dark">
                “{order.giftNote}”
              </p>
            </section>
          )}

          <section className="mt-7">
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 className="text-[10px] font-medium uppercase tracking-[0.2em] text-black/50">
                Items to pack
              </h2>
              <span className="text-[11px] text-black/45">
                {itemCount} piece{itemCount === 1 ? '' : 's'}
              </span>
            </div>
            <div className="overflow-hidden rounded-xl border border-black/10">
              <table className="w-full text-left text-sm">
                <thead className="bg-black/[0.04] text-[10px] uppercase tracking-[0.16em] text-black/50">
                  <tr>
                    <th className="px-4 py-3 font-medium">Item</th>
                    <th className="w-20 px-4 py-3 text-center font-medium">Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((item, index) => (
                    <tr key={`${item.name}-${index}`} className="border-t border-black/8">
                      <td className="px-4 py-3.5 text-black-dark">{item.name}</td>
                      <td className="px-4 py-3.5 text-center font-medium tabular-nums text-black-dark">
                        {item.quantity}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[11px] text-black/45">
              No prices are printed on this packing slip.
            </p>
          </section>

          <footer className="mt-10 flex flex-col gap-1 border-t border-black/10 pt-5 text-[11px] leading-relaxed text-black/50 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-medium text-black-dark">AMAPELS · Abuja, Nigeria</p>
              <p>Packed with care. Please handle with love.</p>
            </div>
            <div className="sm:text-right">
              <p>Questions? amapelsng@gmail.com</p>
              <p>0816 123 8148</p>
            </div>
          </footer>
        </article>
      </div>
    </div>
  )
}
