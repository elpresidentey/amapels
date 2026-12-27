'use client'

import { useRef } from 'react'
import { Printer } from 'lucide-react'
import { formatNaira } from '@/lib/pricing'

interface ReceiptItem {
  name: string
  quantity: number
  price: number
}

interface PrintableReceiptProps {
  orderNumber: string
  trackingNumber: string
  paymentReference: string
  orderDate: string
  customerEmail: string
  customerName?: string
  customerPhone?: string
  totalAmount: string
  subtotal?: number
  shippingCost?: number
  discountTotal?: number
  tax?: number
  deliveryOptionLabel?: string | null
  deliveryEtaLabel?: string | null
  deliveryZoneName?: string | null
  recipientName?: string | null
  recipientPhone?: string | null
  giftNote?: string | null
  items?: ReceiptItem[]
  shippingAddress?: {
    street: string
    city?: string
    area?: string
    landmark?: string
    state: string
    postalCode?: string
    country: string
  }
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export default function PrintableReceipt(props: PrintableReceiptProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null)

  const handlePrint = () => {
    const {
      orderNumber,
      trackingNumber,
      paymentReference,
      orderDate,
      customerEmail,
      customerName,
      customerPhone,
      totalAmount,
      subtotal,
      shippingCost,
      discountTotal,
      tax,
      deliveryOptionLabel,
      deliveryEtaLabel,
      deliveryZoneName,
      recipientName,
      recipientPhone,
      giftNote,
      items,
      shippingAddress,
    } = props

    const itemRows =
      items && items.length > 0
        ? items
            .map(
              (item) => `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid #e8e3dc;font-size:13px;color:#3a3530;">${escapeHtml(item.name)} <span style="color:#9a8a72;">×${Number(item.quantity) || 0}</span></td>
          <td style="padding:10px 0;border-bottom:1px solid #e8e3dc;font-size:13px;color:#3a3530;text-align:right;">${escapeHtml(formatNaira(Number(item.price) * Number(item.quantity)))}</td>
        </tr>`
            )
            .join('')
        : ''

    const discount = Number(discountTotal) || 0
    const deliveryLabel = deliveryOptionLabel
      ? `Delivery — ${escapeHtml(deliveryOptionLabel)}`
      : 'Delivery'
    const logoSrc = `${typeof window !== 'undefined' ? window.location.origin : ''}/images/brand/wordmark-ink.png`
    const addressArea = shippingAddress?.area || shippingAddress?.city || ''
    const etaText = deliveryEtaLabel || null

    const receiptHtml = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8">
<style>
  @page { margin: 0; }
  body { margin: 0; padding: 0; font-family: Georgia, 'Times New Roman', serif; background: #faf8f5; color: #1a1714; }
  .receipt { max-width: 600px; margin: 0 auto; padding: 48px 40px; background: #fff; }
  .header { text-align: center; border-bottom: 1px solid #d4c5a0; padding-bottom: 32px; margin-bottom: 32px; }
  .header img { display: block; margin: 0 auto; width: 190px; height: auto; }
  .header p { margin: 8px 0 0; font-size: 10px; letter-spacing: 3px; color: #9a8a72; text-transform: uppercase; }
  .badge { display: inline-block; background: #1a1714; color: #fff; padding: 6px 16px; font-size: 10px; letter-spacing: 2px; text-transform: uppercase; margin-bottom: 24px; }
  .section-title { font-size: 10px; letter-spacing: 2px; color: #9a8a72; text-transform: uppercase; margin: 24px 0 12px; }
  .detail-row { display: flex; justify-content: space-between; gap: 16px; padding: 6px 0; font-size: 13px; }
  .detail-row .label { color: #6a6560; }
  .detail-row .value { color: #1a1714; font-weight: 500; text-align: right; word-break: break-word; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0 24px; }
  th { text-align: left; padding: 8px 0; font-size: 10px; letter-spacing: 2px; color: #9a8a72; text-transform: uppercase; border-bottom: 1px solid #1a1714; }
  th:last-child { text-align: right; }
  .totals { margin-top: 16px; border-top: 1px solid #e8e3dc; padding-top: 16px; }
  .totals .row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 13px; color: #6a6560; }
  .totals .grand-total { display: flex; justify-content: space-between; padding: 12px 0 0; margin-top: 12px; border-top: 2px solid #1a1714; font-size: 16px; color: #1a1714; font-weight: 700; }
  .address { background: #faf8f5; padding: 16px; margin: 8px 0 16px; font-size: 13px; line-height: 1.6; color: #3a3530; }
  .footer { text-align: center; margin-top: 32px; padding-top: 24px; border-top: 1px solid #e8e3dc; font-size: 11px; color: #9a8a72; letter-spacing: 1px; }
</style>
</head>
<body>
<div class="receipt">
  <div class="header">
    <img src="${logoSrc}" alt="AMAPELS" />
    <p>Nigerian Artistry, Global Elegance</p>
  </div>

  <div style="text-align:center;"><span class="badge">Payment Receipt</span></div>

  <div style="margin-bottom:24px;">
    <div class="detail-row"><span class="label">Order Number</span><span class="value" style="font-family:monospace;">${escapeHtml(orderNumber)}</span></div>
    <div class="detail-row"><span class="label">Tracking Number</span><span class="value" style="font-family:monospace;">${escapeHtml(trackingNumber)}</span></div>
    <div class="detail-row"><span class="label">Payment Reference</span><span class="value" style="font-family:monospace;">${escapeHtml(paymentReference)}</span></div>
    <div class="detail-row"><span class="label">Order Date</span><span class="value">${escapeHtml(orderDate)}</span></div>
  </div>

  ${
    customerName
      ? `
  <div class="section-title" style="margin-top:0;">Customer</div>
  <div style="margin-bottom:24px;">
    <div class="detail-row"><span class="label">Name</span><span class="value">${escapeHtml(customerName)}</span></div>
    <div class="detail-row"><span class="label">Email</span><span class="value">${escapeHtml(customerEmail)}</span></div>
    ${customerPhone ? `<div class="detail-row"><span class="label">Phone</span><span class="value">${escapeHtml(customerPhone)}</span></div>` : ''}
  </div>`
      : `<div style="margin-bottom:16px;font-size:13px;color:#3a3530;">${escapeHtml(customerEmail)}</div>`
  }

  ${
    items && items.length > 0
      ? `
  <div class="section-title">Order Items</div>
  <table>
    <thead><tr><th>Item</th><th>Amount</th></tr></thead>
    <tbody>${itemRows}</tbody>
  </table>
  <div class="totals">
    ${typeof subtotal === 'number' ? `<div class="row"><span>Subtotal</span><span>${escapeHtml(formatNaira(subtotal))}</span></div>` : ''}
    ${discount > 0 ? `<div class="row"><span>Discount</span><span>−${escapeHtml(formatNaira(discount))}</span></div>` : ''}
    ${typeof shippingCost === 'number' ? `<div class="row"><span>${deliveryLabel}</span><span>${escapeHtml(formatNaira(shippingCost))}</span></div>` : ''}
    ${typeof tax === 'number' && tax > 0 ? `<div class="row"><span>VAT (7.5%)</span><span>${escapeHtml(formatNaira(tax))}</span></div>` : ''}
    <div class="grand-total"><span>Total Paid</span><span>${escapeHtml(totalAmount)}</span></div>
  </div>`
      : `
  <div class="totals">
    <div class="grand-total"><span>Total Paid</span><span>${escapeHtml(totalAmount)}</span></div>
  </div>`
  }

  ${
    shippingAddress
      ? `
  <div class="section-title">${recipientName ? 'Gift Delivery To' : 'Shipping Address'}</div>
  <div class="address">
    ${escapeHtml(shippingAddress.street)}<br>
    ${escapeHtml(addressArea)}${shippingAddress.postalCode ? ` ${escapeHtml(shippingAddress.postalCode)}` : ''}, ${escapeHtml(shippingAddress.state)}<br>
    ${shippingAddress.landmark ? `Landmark: ${escapeHtml(shippingAddress.landmark)}<br>` : ''}
    ${escapeHtml(shippingAddress.country)}
  </div>`
      : ''
  }

  ${
    recipientName
      ? `
  <div class="section-title">Recipient</div>
  <div class="address">
    ${escapeHtml(recipientName)}${recipientPhone ? `<br>${escapeHtml(recipientPhone)}` : ''}
    ${giftNote ? `<br><br><em>&ldquo;${escapeHtml(giftNote).replace(/\n/g, '<br>')}&rdquo;</em>` : ''}
  </div>`
      : ''
  }

  ${
    etaText
      ? `<div class="section-title">Estimated Delivery</div><div style="font-size:13px;color:#3a3530;">${escapeHtml(etaText)}${deliveryZoneName ? ` &middot; ${escapeHtml(deliveryZoneName)} zone` : ''}</div>`
      : ''
  }

  <div style="margin-top:24px;padding:16px;background:#faf8f5;border-left:3px solid #d4c5a0;font-size:12px;color:#6a6560;font-style:italic;">
    &ldquo;Every piece of jewellery tells a story — ours begins with you.&rdquo;
  </div>

  <div class="footer">
    <img src="${logoSrc}" width="120" alt="AMAPELS" style="display:block;margin:0 auto 10px;width:120px;height:auto;" />
    Abuja, Nigeria<br>
    Designed with passion. Worn with purpose.<br>
    <span style="font-size:10px;">For inquiries: amapelsng@gmail.com</span>
  </div>
</div>
</body>
</html>`

    const iframe = iframeRef.current
    if (!iframe) return

    const doc = iframe.contentWindow?.document
    if (!doc) return

    doc.open()
    doc.write(receiptHtml)
    doc.close()

    setTimeout(() => {
      iframe.contentWindow?.focus()
      iframe.contentWindow?.print()
    }, 250)
  }

  return (
    <>
      <iframe
        ref={iframeRef}
        style={{ position: 'absolute', width: 0, height: 0, border: 0, visibility: 'hidden' }}
        title="print-frame"
      />
      <button
        onClick={handlePrint}
        className="flex w-full items-center justify-center gap-2.5 bg-black px-6 py-3.5 text-[10px] font-medium uppercase tracking-[0.22em] text-white transition-all hover:bg-gold hover:text-black-dark sm:text-[11px]"
      >
        <Printer size={14} />
        Print Receipt
      </button>
    </>
  )
}
