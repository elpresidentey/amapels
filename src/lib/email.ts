import { Resend } from 'resend'

// eslint-disable-next-line
const nodemailer = require('nodemailer')

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://amapelsng.com').replace(/\/$/, '')

// The sender MUST be on a domain verified in Resend. A gmail.com address can
// never be used as `from` — Resend rejects it.
const FROM_EMAIL = process.env.EMAIL_FROM?.trim() || 'AMAPELS <orders@amapelsng.com>'
const REPLY_TO = process.env.EMAIL_REPLY_TO?.trim() || 'amapelsng@gmail.com'

// Gmail SMTP fallback: works without any DNS setup, sends as the Gmail address
// itself. Used when GMAIL_APP_PASSWORD is configured; otherwise Resend.
const GMAIL_USER = process.env.GMAIL_USER?.trim() || 'amapelsng@gmail.com'
const GMAIL_APP_PASSWORD = process.env.GMAIL_APP_PASSWORD?.trim()
const GMAIL_FROM = `AMAPELS <${GMAIL_USER}>`

export interface OrderEmailItem {
  name: string
  quantity: number
  price: number
}

export interface OrderConfirmationData {
  customerName: string
  customerEmail: string
  customerPhone?: string | null
  orderNumber: string
  items: OrderEmailItem[]
  subtotal?: number
  shippingCost?: number
  discount?: number
  tax?: number
  total: number
  paymentReference?: string | null
  estimatedDelivery?: string | null
  deliveryOptionLabel?: string | null
  deliveryZoneName?: string | null
  deliveryEtaLabel?: string | null
  recipientName?: string | null
  recipientPhone?: string | null
  giftNote?: string | null
  shippingAddress: {
    street: string
    city: string
    state: string
    country: string
    postalCode?: string
    area?: string
    landmark?: string
  }
}

export interface EmailResult {
  sent: boolean
  skipped?: boolean
  reason?: string
  id?: string
  provider?: 'gmail' | 'resend'
}

// Checkout waits on this call, so cap it. A slow provider must not turn a paid
// order into a client-side timeout while the order actually succeeded.
const EMAIL_TIMEOUT_MS = 8000

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        console.error('Email request rejected:', error)
        resolve(null)
      }
    )
  })
}

let resendState: { client: Resend | null; reason?: string } | null = null

/**
 * Lazily create the Resend client and validate the key shape.
 *
 * A missing or malformed key is a configuration problem, not a runtime error:
 * orders must still succeed, so callers get `{ sent: false, skipped: true }`
 * and the reason is logged once by the caller.
 */
function getResend(): { client: Resend | null; reason?: string } {
  if (resendState) return resendState

  const key = process.env.RESEND_API_KEY?.trim()
  if (!key) {
    resendState = { client: null, reason: 'RESEND_API_KEY is not set' }
    return resendState
  }

  // Real Resend keys start with re_ and are ~36 characters. Catching this
  // early turns a silent provider failure into an actionable log line.
  if (!key.startsWith('re_') || key.length < 20) {
    resendState = {
      client: null,
      reason: 'RESEND_API_KEY does not look valid (expected re_...)',
    }
    return resendState
  }

  resendState = { client: new Resend(key) }
  return resendState
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function money(value: number): string {
  return `₦${Math.round(value).toLocaleString('en-NG')}`
}

function buildOrderHtml(data: OrderConfirmationData): string {
  const itemsHtml = data.items
    .map(
      (item) => `
      <tr>
        <td style="padding:10px 0;border-bottom:1px solid #e8e3dc;font-size:14px;color:#3a3530;">${escapeHtml(item.name)} &times; ${item.quantity}</td>
        <td style="padding:10px 0;border-bottom:1px solid #e8e3dc;font-size:14px;color:#3a3530;text-align:right;white-space:nowrap;">${money(item.price * item.quantity)}</td>
      </tr>`
    )
    .join('')

  const hasBreakdown =
    typeof data.subtotal === 'number' ||
    typeof data.shippingCost === 'number' ||
    typeof data.tax === 'number' ||
    typeof data.discount === 'number'

  const deliveryLabel = data.deliveryOptionLabel
    ? `Delivery — ${escapeHtml(data.deliveryOptionLabel)}`
    : 'Delivery'

  const breakdownHtml = hasBreakdown
    ? `
            ${typeof data.subtotal === 'number' ? `<tr><td style="padding:2px 0;font-size:13px;color:#6a6560;">Subtotal</td><td style="padding:2px 0;font-size:13px;color:#3a3530;text-align:right;">${money(data.subtotal)}</td></tr>` : ''}
            ${typeof data.discount === 'number' && data.discount > 0 ? `<tr><td style="padding:2px 0;font-size:13px;color:#6a6560;">Discount</td><td style="padding:2px 0;font-size:13px;color:#3a3530;text-align:right;">−${money(data.discount)}</td></tr>` : ''}
            ${typeof data.shippingCost === 'number' ? `<tr><td style="padding:2px 0;font-size:13px;color:#6a6560;">${deliveryLabel}</td><td style="padding:2px 0;font-size:13px;color:#3a3530;text-align:right;">${money(data.shippingCost)}</td></tr>` : ''}
            ${typeof data.tax === 'number' && data.tax > 0 ? `<tr><td style="padding:2px 0;font-size:13px;color:#6a6560;">VAT (7.5%)</td><td style="padding:2px 0;font-size:13px;color:#3a3530;text-align:right;">${money(data.tax)}</td></tr>` : ''}`
    : ''

  const etaText = data.deliveryEtaLabel || data.estimatedDelivery || null
  const estimateHtml = etaText
    ? `<p style="margin:16px 0 0;font-size:13px;color:#6a6560;">Estimated delivery: ${escapeHtml(etaText)}${data.deliveryZoneName ? ` &middot; ${escapeHtml(data.deliveryZoneName)} zone` : ''}</p>`
    : `<p style="margin:16px 0 0;font-size:13px;color:#6a6560;">We&rsquo;ll email you again as soon as your parcel is on its way.</p>`

  const addressArea = data.shippingAddress.area || data.shippingAddress.city
  const addressLinesHtml = [
    escapeHtml(data.shippingAddress.street),
    escapeHtml(addressArea) +
      (data.shippingAddress.postalCode
        ? `, ${escapeHtml(data.shippingAddress.postalCode)}`
        : '') +
      `, ${escapeHtml(data.shippingAddress.state)}`,
    ...(data.shippingAddress.landmark
      ? [`Landmark: ${escapeHtml(data.shippingAddress.landmark)}`]
      : []),
    escapeHtml(data.shippingAddress.country),
  ]

  const giftHtml = data.recipientName
    ? `
          <div style="margin:24px 0 0;padding:20px;background:#faf8f5;border-left:3px solid #d4c5a0;">
            <p style="margin:0 0 8px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;">${data.giftNote ? 'Gift For' : 'Recipient'}</p>
            <p style="margin:0;font-size:13px;color:#3a3530;line-height:1.6;">
              ${escapeHtml(data.recipientName)}${data.recipientPhone ? `<br>${escapeHtml(data.recipientPhone)}` : ''}
            </p>
            ${data.giftNote ? `<p style="margin:12px 0 0;font-size:13px;color:#3a3530;line-height:1.6;font-style:italic;">&ldquo;${escapeHtml(data.giftNote).replace(/\n/g, '<br>')}&rdquo;</p>` : ''}
          </div>`
    : ''

  const trackingUrl = `${SITE_URL}/track-order?ref=${encodeURIComponent(data.orderNumber)}`

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Your AMAPELS order</title>
</head>
<body style="margin:0;padding:0;background:#faf8f5;font-family:Georgia,'Times New Roman',serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your order ${escapeHtml(data.orderNumber)} is confirmed. Thank you for shopping with AMAPELS.</div>
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#faf8f5;">
    <tr><td align="center" style="padding:40px 20px;">
      <table width="540" cellpadding="0" cellspacing="0" style="width:100%;max-width:540px;background:#ffffff;border:1px solid #e8e3dc;">
        <tr><td style="padding:48px 40px 32px;text-align:center;border-bottom:1px solid #d4c5a0;">
          <img src="${SITE_URL}/images/brand/wordmark-ink.png" width="190" alt="AMAPELS" style="display:block;margin:0 auto;width:190px;max-width:100%;height:auto;" />
          <p style="margin:14px 0 0;font-size:11px;letter-spacing:3px;color:#9a8a72;text-transform:uppercase;">Nigerian Artistry, Global Elegance</p>
        </td></tr>
        <tr><td style="padding:40px;">
          <p style="margin:0 0 16px;font-size:15px;color:#3a3530;line-height:1.7;">Dear ${escapeHtml(data.customerName)},</p>
          <p style="margin:0 0 16px;font-size:15px;color:#3a3530;line-height:1.7;">Thank you for your order. Each piece you&rsquo;ve chosen carries a story &mdash; of Nigerian style, of moments waiting to be made. We&rsquo;re honoured to be part of your journey.</p>

          <div style="margin:32px 0;padding:24px;background:#faf8f5;border-left:3px solid #d4c5a0;">
            <p style="margin:0 0 4px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;">Order Reference</p>
            <p style="margin:0;font-size:20px;color:#1a1714;letter-spacing:2px;">${escapeHtml(data.orderNumber)}</p>
            ${data.paymentReference ? `<p style="margin:8px 0 0;font-size:11px;color:#9a8a72;">Payment reference: ${escapeHtml(data.paymentReference)}</p>` : ''}
          </div>

          <table width="100%" cellpadding="0" cellspacing="0" style="margin:32px 0;">
            <tr>
              <td style="padding-bottom:12px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;border-bottom:2px solid #1a1714;">Item</td>
              <td style="padding-bottom:12px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;border-bottom:2px solid #1a1714;text-align:right;">Amount</td>
            </tr>
            ${itemsHtml}
          </table>

          <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px;">
            ${breakdownHtml}
            <tr>
              <td style="padding-top:12px;border-top:2px solid #1a1714;font-size:14px;color:#9a8a72;">Total paid</td>
              <td style="padding-top:12px;border-top:2px solid #1a1714;font-size:22px;color:#1a1714;letter-spacing:1px;text-align:right;">${money(data.total)}</td>
            </tr>
          </table>

          <table width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 8px;">
            <tr><td align="center">
              <a href="${trackingUrl}" style="display:inline-block;padding:14px 28px;background:#1a1714;color:#f5f0e8;font-size:12px;letter-spacing:2px;text-transform:uppercase;text-decoration:none;">Track Your Order</a>
            </td></tr>
          </table>
          ${estimateHtml}

          <div style="margin:32px 0;padding:20px;background:#faf8f5;">
            <p style="margin:0 0 8px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;">${data.recipientName ? 'Gift Delivery To' : 'Shipping To'}</p>
            <p style="margin:0;font-size:13px;color:#3a3530;line-height:1.6;">
              ${addressLinesHtml.join('<br>')}
            </p>
          </div>
          ${giftHtml}

          <p style="margin:0;font-size:13px;color:#6a6560;line-height:1.6;font-style:italic;">"Every piece of jewellery tells a story &mdash; ours begins with you."</p>
        </td></tr>
        <tr><td style="padding:32px 40px;background:#1a1714;text-align:center;">
          <img src="${SITE_URL}/images/brand/wordmark-gold.png" width="140" alt="AMAPELS" style="display:block;margin:0 auto 12px;width:140px;max-width:100%;height:auto;" />
          <p style="margin:0;font-size:11px;color:#9a8a72;letter-spacing:2px;">Abuja, Nigeria</p>
          <p style="margin:6px 0 0;font-size:10px;color:#6a6560;">Designed with passion. Worn with purpose.</p>
          <p style="margin:14px 0 0;font-size:10px;color:#6a6560;">Questions? Reply to this email or write to ${escapeHtml(REPLY_TO)}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

function buildOrderText(data: OrderConfirmationData): string {
  const addressArea = data.shippingAddress.area || data.shippingAddress.city
  const etaText = data.deliveryEtaLabel || data.estimatedDelivery || null

  const lines = [
    `Dear ${data.customerName},`,
    '',
    'Thank you for your order. We are honoured to be part of your journey.',
    '',
    `Order reference: ${data.orderNumber}`,
    data.paymentReference ? `Payment reference: ${data.paymentReference}` : '',
    '',
    'Items:',
    ...data.items.map(
      (item) => `  ${item.name} x${item.quantity} — ${money(item.price * item.quantity)}`
    ),
    '',
    ...(typeof data.subtotal === 'number' ? [`Subtotal: ${money(data.subtotal)}`] : []),
    ...(typeof data.discount === 'number' && data.discount > 0
      ? [`Discount: −${money(data.discount)}`]
      : []),
    ...(typeof data.shippingCost === 'number'
      ? [`Delivery${data.deliveryOptionLabel ? ` (${data.deliveryOptionLabel})` : ''}: ${money(data.shippingCost)}`]
      : []),
    ...(typeof data.tax === 'number' && data.tax > 0 ? [`VAT (7.5%): ${money(data.tax)}`] : []),
    `Total paid: ${money(data.total)}`,
    '',
    data.recipientName ? 'Gift delivery to:' : 'Shipping to:',
    `  ${data.shippingAddress.street}`,
    `  ${addressArea}, ${data.shippingAddress.state}`,
    ...(data.shippingAddress.landmark ? [`  Landmark: ${data.shippingAddress.landmark}`] : []),
    `  ${data.shippingAddress.country}`,
    ...(data.recipientName
      ? [
          '',
          `Recipient: ${data.recipientName}${data.recipientPhone ? ` (${data.recipientPhone})` : ''}`,
          ...(data.giftNote ? [`Gift note: "${data.giftNote}"`] : []),
        ]
      : []),
    '',
    etaText
      ? `Estimated delivery: ${etaText}${data.deliveryZoneName ? ` (${data.deliveryZoneName} zone)` : ''}`
      : 'We will email you again as soon as your parcel is on its way.',
    '',
    `Track your order: ${SITE_URL}/track-order?ref=${encodeURIComponent(data.orderNumber)}`,
    '',
    'AMAPELS — Abuja, Nigeria',
    `Questions? Reply to this email or write to ${REPLY_TO}`,
  ]

  return lines.filter((line) => line !== '').join('\n')
}

let gmailTransport: any = null

/**
 * Gmail SMTP transport, used when GMAIL_APP_PASSWORD is configured.
 * Requires 2-Step Verification + an App Password on the Google account.
 */
function getGmailTransport() {
  if (!GMAIL_APP_PASSWORD) return null

  if (!gmailTransport) {
    gmailTransport = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: GMAIL_USER,
        // App passwords are displayed in groups of four; spaces are not part of it.
        pass: GMAIL_APP_PASSWORD.replace(/\s+/g, ''),
      },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 12000,
    })
  }

  return gmailTransport
}

export async function sendCustomerLoginCode(email: string, code: string): Promise<EmailResult> {
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { sent: false, skipped: true, reason: 'Invalid customer email address' }
  }

  const subject = 'Your AMAPELS sign-in code'
  const text = `Your AMAPELS verification code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`
  const html = `<!doctype html><html><body style="margin:0;padding:32px;background:#faf6ef;font-family:Arial,sans-serif;color:#211b15"><div style="max-width:520px;margin:auto;padding:32px;background:#fffdf8;border:1px solid #e8dfd0"><p style="font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#80602a">AMAPELS</p><h1 style="font-size:24px;font-weight:400">Your sign-in code</h1><p>Enter this code to securely sign in to your AMAPELS account:</p><p style="font-size:32px;letter-spacing:8px;font-weight:600">${escapeHtml(code)}</p><p style="font-size:13px;color:#655f57">This code expires in 10 minutes. If you did not request it, you can ignore this email.</p></div></body></html>`

  const gmail = getGmailTransport()
  if (gmail) {
    const result = await withTimeout<any>(gmail.sendMail({
      from: GMAIL_FROM,
      replyTo: GMAIL_USER,
      to: email,
      subject,
      text,
      html,
    }), EMAIL_TIMEOUT_MS)
    return result
      ? { sent: true, id: result.messageId, provider: 'gmail' }
      : { sent: false, reason: 'Gmail SMTP timed out', provider: 'gmail' }
  }

  const { client, reason } = getResend()
  if (!client) return { sent: false, skipped: true, reason }

  const response = await withTimeout(client.emails.send({
    from: FROM_EMAIL,
    replyTo: REPLY_TO,
    to: email,
    subject,
    text,
    html,
  }), EMAIL_TIMEOUT_MS)
  if (!response) return { sent: false, reason: 'Email provider timed out', provider: 'resend' }
  if (response.error) return { sent: false, reason: response.error.message, provider: 'resend' }
  return { sent: true, id: response.data?.id, provider: 'resend' }
}

/**
 * Send the order confirmation. Never throws: a mail outage must not turn a
 * paid order into a failed checkout.
 */
export async function sendOrderConfirmation(
  data: OrderConfirmationData
): Promise<EmailResult> {
  if (!data.customerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.customerEmail)) {
    return { sent: false, skipped: true, reason: 'Invalid customer email address' }
  }

  const subject = `Order ${data.orderNumber} confirmed — AMAPELS`
  const html = buildOrderHtml(data)
  const text = buildOrderText(data)

  // Prefer Gmail when configured: it needs no DNS verification.
  const gmail = getGmailTransport()
  if (gmail) {
    try {
      const info = await withTimeout<any>(
        gmail.sendMail({
          from: GMAIL_FROM,
          replyTo: GMAIL_USER,
          to: data.customerEmail,
          subject,
          html,
          text,
        }),
        EMAIL_TIMEOUT_MS
      )

      if (!info) {
        console.error('Gmail SMTP timed out after', EMAIL_TIMEOUT_MS, 'ms')
        return { sent: false, reason: 'Gmail SMTP timed out', provider: 'gmail' }
      }

      console.log(`Order confirmation sent via Gmail: ${data.orderNumber}`)
      return { sent: true, id: info.messageId, provider: 'gmail' }
    } catch (error) {
      console.error('Gmail send error:', error)
      return {
        sent: false,
        reason: error instanceof Error ? error.message : 'Unknown Gmail error',
        provider: 'gmail',
      }
    }
  }

  const { client, reason } = getResend()
  if (!client) {
    console.warn(`Order confirmation email skipped: ${reason}`)
    return { sent: false, skipped: true, reason }
  }

  try {
    const response = await withTimeout(
      client.emails.send({
        from: FROM_EMAIL,
        replyTo: REPLY_TO,
        to: data.customerEmail,
        subject,
        html,
        text,
      }),
      EMAIL_TIMEOUT_MS
    )

    if (!response) {
      console.error('Order confirmation email timed out after', EMAIL_TIMEOUT_MS, 'ms')
      return { sent: false, reason: 'Email provider timed out', provider: 'resend' }
    }

    const { data: result, error } = response

    if (error) {
      console.error('Failed to send order confirmation:', error)
      return { sent: false, reason: error.message, provider: 'resend' }
    }

    return { sent: true, id: result?.id, provider: 'resend' }
  } catch (error) {
    console.error('Order confirmation email error:', error)
    return {
      sent: false,
      reason: error instanceof Error ? error.message : 'Unknown email error',
      provider: 'resend',
    }
  }
}

interface EmailPayload {
  to: string | string[]
  subject: string
  html: string
  text: string
}

/** Shared sender for internal alerts and fulfilment updates. Never throws. */
async function deliverEmail(payload: EmailPayload): Promise<EmailResult> {
  const gmail = getGmailTransport()
  if (gmail) {
    try {
      const info = await withTimeout<any>(
        gmail.sendMail({
          from: GMAIL_FROM,
          replyTo: GMAIL_USER,
          to: payload.to,
          subject: payload.subject,
          html: payload.html,
          text: payload.text,
        }),
        EMAIL_TIMEOUT_MS
      )
      if (!info) {
        return { sent: false, reason: 'Gmail SMTP timed out', provider: 'gmail' }
      }
      return { sent: true, id: info.messageId, provider: 'gmail' }
    } catch (error) {
      return {
        sent: false,
        reason: error instanceof Error ? error.message : 'Unknown Gmail error',
        provider: 'gmail',
      }
    }
  }

  const { client, reason } = getResend()
  if (!client) return { sent: false, skipped: true, reason }

  try {
    const response = await withTimeout(
      client.emails.send({
        from: FROM_EMAIL,
        replyTo: REPLY_TO,
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        text: payload.text,
      }),
      EMAIL_TIMEOUT_MS
    )
    if (!response) {
      return { sent: false, reason: 'Email provider timed out', provider: 'resend' }
    }
    const { data, error } = response
    if (error) return { sent: false, reason: error.message, provider: 'resend' }
    return { sent: true, id: data?.id, provider: 'resend' }
  } catch (error) {
    return {
      sent: false,
      reason: error instanceof Error ? error.message : 'Unknown email error',
      provider: 'resend',
    }
  }
}

/** Where paid-order alerts go: ORDER_ALERT_EMAIL, then ADMIN_EMAIL, then reply-to. */
export function getOwnerAlertRecipients(): string[] {
  const raw = (
    process.env.ORDER_ALERT_EMAIL?.trim() ||
    process.env.ADMIN_EMAIL?.trim() ||
    REPLY_TO
  )
  const seen = new Set<string>()
  const recipients: string[] = []
  for (const part of raw.split(',')) {
    const email = part.trim()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue
    const key = email.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    recipients.push(email)
  }
  return recipients
}

function ownerAddressLines(data: OrderConfirmationData): string[] {
  const addressArea = data.shippingAddress.area || data.shippingAddress.city
  return [
    data.shippingAddress.street,
    `${addressArea}${data.shippingAddress.postalCode ? `, ${data.shippingAddress.postalCode}` : ''}, ${data.shippingAddress.state}`,
    ...(data.shippingAddress.landmark ? [`Landmark: ${data.shippingAddress.landmark}`] : []),
    data.shippingAddress.country,
  ].filter(Boolean)
}

function buildOwnerOrderHtml(data: OrderConfirmationData): string {
  const itemsHtml = data.items
    .map(
      (item) => `
      <tr>
        <td style="padding:10px 0;border-bottom:1px solid #e8e3dc;font-size:14px;color:#3a3530;">${escapeHtml(item.name)} &times; ${item.quantity}</td>
        <td style="padding:10px 0;border-bottom:1px solid #e8e3dc;font-size:14px;color:#3a3530;text-align:right;white-space:nowrap;">${money(item.price * item.quantity)}</td>
      </tr>`
    )
    .join('')

  const etaText = data.deliveryEtaLabel || data.estimatedDelivery || null
  const deliveryLabel = data.deliveryOptionLabel
    ? `Delivery — ${escapeHtml(data.deliveryOptionLabel)}`
    : 'Delivery'
  const addressHtml = ownerAddressLines(data).map(escapeHtml).join('<br>')
  const recipientHtml = data.recipientName
    ? `
          <div style="margin:20px 0 0;padding:18px;background:#faf8f5;border-left:3px solid #d4c5a0;">
            <p style="margin:0 0 8px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;">${data.giftNote ? 'Gift For' : 'Recipient'}</p>
            <p style="margin:0;font-size:13px;color:#3a3530;line-height:1.6;">
              ${escapeHtml(data.recipientName)}${data.recipientPhone ? `<br>${escapeHtml(data.recipientPhone)}` : ''}
            </p>
            ${data.giftNote ? `<p style="margin:12px 0 0;font-size:13px;color:#3a3530;line-height:1.6;font-style:italic;">&ldquo;${escapeHtml(data.giftNote).replace(/\n/g, '<br>')}&rdquo;</p>` : ''}
          </div>`
    : ''

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>New paid order ${escapeHtml(data.orderNumber)}</title>
</head>
<body style="margin:0;padding:0;background:#faf8f5;font-family:Georgia,'Times New Roman',serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#faf8f5;">
    <tr><td align="center" style="padding:40px 20px;">
      <table width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e8e3dc;">
        <tr><td style="padding:36px 40px 24px;text-align:center;border-bottom:1px solid #d4c5a0;">
          <img src="${SITE_URL}/images/brand/wordmark-ink.png" width="170" alt="AMAPELS" style="display:block;margin:0 auto;width:170px;max-width:100%;height:auto;" />
          <p style="margin:14px 0 0;font-size:11px;letter-spacing:3px;color:#9a8a72;text-transform:uppercase;">New Paid Order</p>
        </td></tr>
        <tr><td style="padding:36px 40px;">
          <p style="margin:0 0 6px;font-size:24px;color:#1a1714;letter-spacing:1px;">${escapeHtml(data.orderNumber)}</p>
          <p style="margin:0 0 24px;font-size:14px;color:#6a6560;">A new order has been paid. Time to prepare it for delivery.</p>

          <div style="margin:0 0 24px;padding:20px;background:#faf8f5;border-left:3px solid #d4c5a0;">
            <p style="margin:0 0 8px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;">Customer</p>
            <p style="margin:0;font-size:14px;color:#3a3530;line-height:1.7;">
              ${escapeHtml(data.customerName)}<br>
              <a href="mailto:${escapeHtml(data.customerEmail)}" style="color:#1a1714;">${escapeHtml(data.customerEmail)}</a>
              ${data.customerPhone ? `<br>${escapeHtml(data.customerPhone)}` : ''}
            </p>
          </div>

          <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px;">
            <tr>
              <td style="padding-bottom:10px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;border-bottom:2px solid #1a1714;">Item</td>
              <td style="padding-bottom:10px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;border-bottom:2px solid #1a1714;text-align:right;">Amount</td>
            </tr>
            ${itemsHtml}
          </table>

          <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
            ${typeof data.subtotal === 'number' ? `<tr><td style="padding:2px 0;font-size:13px;color:#6a6560;">Subtotal</td><td style="padding:2px 0;font-size:13px;color:#3a3530;text-align:right;">${money(data.subtotal)}</td></tr>` : ''}
            ${typeof data.discount === 'number' && data.discount > 0 ? `<tr><td style="padding:2px 0;font-size:13px;color:#6a6560;">Discount</td><td style="padding:2px 0;font-size:13px;color:#3a3530;text-align:right;">−${money(data.discount)}</td></tr>` : ''}
            ${typeof data.shippingCost === 'number' ? `<tr><td style="padding:2px 0;font-size:13px;color:#6a6560;">${deliveryLabel}</td><td style="padding:2px 0;font-size:13px;color:#3a3530;text-align:right;">${money(data.shippingCost)}</td></tr>` : ''}
            ${typeof data.tax === 'number' && data.tax > 0 ? `<tr><td style="padding:2px 0;font-size:13px;color:#6a6560;">VAT (7.5%)</td><td style="padding:2px 0;font-size:13px;color:#3a3530;text-align:right;">${money(data.tax)}</td></tr>` : ''}
            <tr>
              <td style="padding-top:10px;border-top:2px solid #1a1714;font-size:13px;color:#9a8a72;">Total paid</td>
              <td style="padding-top:10px;border-top:2px solid #1a1714;font-size:20px;color:#1a1714;text-align:right;">${money(data.total)}</td>
            </tr>
          </table>

          <div style="margin:0 0 16px;padding:18px;background:#faf8f5;">
            <p style="margin:0 0 8px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;">${data.recipientName ? 'Gift Delivery To' : 'Deliver To'}</p>
            <p style="margin:0;font-size:13px;color:#3a3530;line-height:1.7;">${addressHtml}</p>
            ${etaText ? `<p style="margin:10px 0 0;font-size:12px;color:#6a6560;">Estimated delivery: ${escapeHtml(etaText)}${data.deliveryZoneName ? ` &middot; ${escapeHtml(data.deliveryZoneName)} zone` : ''}</p>` : ''}
            ${data.paymentReference ? `<p style="margin:6px 0 0;font-size:11px;color:#9a8a72;">Payment reference: ${escapeHtml(data.paymentReference)}</p>` : ''}
          </div>
          ${recipientHtml}

          <table width="100%" cellpadding="0" cellspacing="0" style="margin:28px 0 0;">
            <tr><td align="center">
              <a href="${SITE_URL}/admin/orders" style="display:inline-block;padding:14px 28px;background:#1a1714;color:#f5f0e8;font-size:12px;letter-spacing:2px;text-transform:uppercase;text-decoration:none;">Open Admin Orders</a>
            </td></tr>
          </table>
        </td></tr>
        <tr><td style="padding:24px 40px;background:#1a1714;text-align:center;">
          <p style="margin:0;font-size:10px;color:#6a6560;letter-spacing:1px;">AMAPELS order alerts &middot; Abuja, Nigeria</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

function buildOwnerOrderText(data: OrderConfirmationData): string {
  const etaText = data.deliveryEtaLabel || data.estimatedDelivery || null
  const addressLines = ownerAddressLines(data)
  return [
    `New paid order: ${data.orderNumber}`,
    `Total paid: ${money(data.total)}`,
    '',
    `Customer: ${data.customerName}`,
    `Email: ${data.customerEmail}`,
    ...(data.customerPhone ? [`Phone: ${data.customerPhone}`] : []),
    ...(data.paymentReference ? [`Payment reference: ${data.paymentReference}`] : []),
    '',
    'Items:',
    ...data.items.map(
      (item) => `  ${item.name} x${item.quantity} — ${money(item.price * item.quantity)}`
    ),
    '',
    ...(typeof data.subtotal === 'number' ? [`Subtotal: ${money(data.subtotal)}`] : []),
    ...(typeof data.discount === 'number' && data.discount > 0
      ? [`Discount: −${money(data.discount)}`]
      : []),
    ...(typeof data.shippingCost === 'number'
      ? [`Delivery${data.deliveryOptionLabel ? ` (${data.deliveryOptionLabel})` : ''}: ${money(data.shippingCost)}`]
      : []),
    ...(typeof data.tax === 'number' && data.tax > 0 ? [`VAT (7.5%): ${money(data.tax)}`] : []),
    `Total paid: ${money(data.total)}`,
    '',
    data.recipientName ? 'Gift delivery to:' : 'Deliver to:',
    ...addressLines.map((line) => `  ${line}`),
    ...(etaText
      ? [`Estimated delivery: ${etaText}${data.deliveryZoneName ? ` (${data.deliveryZoneName} zone)` : ''}`]
      : []),
    ...(data.recipientName
      ? [
          '',
          `Recipient: ${data.recipientName}${data.recipientPhone ? ` (${data.recipientPhone})` : ''}`,
          ...(data.giftNote ? [`Gift note: "${data.giftNote}"`] : []),
        ]
      : []),
    '',
    `Open admin orders: ${SITE_URL}/admin/orders`,
  ].join('\n')
}

/** Email the store owner when a paid order is confirmed. Never throws. */
export async function sendOwnerOrderAlert(data: OrderConfirmationData): Promise<EmailResult> {
  const recipients = getOwnerAlertRecipients()
  if (recipients.length === 0) {
    console.warn('Owner order alert skipped: ORDER_ALERT_EMAIL / ADMIN_EMAIL is not configured')
    return { sent: false, skipped: true, reason: 'No owner alert recipient configured' }
  }

  const subject = `New paid order ${data.orderNumber} — ${money(data.total)} — AMAPELS`
  const result = await deliverEmail({
    to: recipients,
    subject,
    html: buildOwnerOrderHtml(data),
    text: buildOwnerOrderText(data),
  })

  if (result.sent) {
    console.log(`Owner order alert sent for ${data.orderNumber} via ${result.provider}`)
  } else {
    console.error(`Owner order alert not sent for ${data.orderNumber}:`, result.reason || 'unknown reason')
  }
  return result
}

export interface OrderStatusUpdateData {
  customerName: string
  customerEmail: string
  orderNumber: string
  status: string
  statusLabel: string
  trackingNumber?: string | null
  estimatedDelivery?: string | null
  note?: string | null
}

const STATUS_UPDATE_COPY: Record<string, { subject: string; heading: string; message: string }> = {
  packed: {
    subject: 'is packed',
    heading: 'Your order is packed',
    message:
      'Your pieces have been carefully checked and packed and are getting ready for dispatch.',
  },
  shipped: {
    subject: 'has shipped',
    heading: 'Your order is on its way',
    message:
      'Your parcel has left the AMAPELS studio and is on its way to you.',
  },
  delivered: {
    subject: 'has been delivered',
    heading: 'Your order has been delivered',
    message:
      'Your AMAPELS parcel has been delivered. We hope you love every piece.',
  },
  cancelled: {
    subject: 'has been cancelled',
    heading: 'Your order has been cancelled',
    message:
      'Your AMAPELS order has been cancelled. If you did not expect this or have any questions, please reply to this email.',
  },
}

function buildStatusUpdateHtml(data: OrderStatusUpdateData): string {
  const trackingUrl = `${SITE_URL}/track-order?ref=${encodeURIComponent(data.orderNumber)}`
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(data.statusLabel)} — ${escapeHtml(data.orderNumber)}</title>
</head>
<body style="margin:0;padding:0;background:#faf8f5;font-family:Georgia,'Times New Roman',serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#faf8f5;">
    <tr><td align="center" style="padding:40px 20px;">
      <table width="540" cellpadding="0" cellspacing="0" style="width:100%;max-width:540px;background:#ffffff;border:1px solid #e8e3dc;">
        <tr><td style="padding:44px 40px 28px;text-align:center;border-bottom:1px solid #d4c5a0;">
          <img src="${SITE_URL}/images/brand/wordmark-ink.png" width="180" alt="AMAPELS" style="display:block;margin:0 auto;width:180px;max-width:100%;height:auto;" />
          <p style="margin:14px 0 0;font-size:11px;letter-spacing:3px;color:#9a8a72;text-transform:uppercase;">Order Update</p>
        </td></tr>
        <tr><td style="padding:36px 40px;">
          <p style="margin:0 0 16px;font-size:15px;color:#3a3530;line-height:1.7;">Dear ${escapeHtml(data.customerName)},</p>
          <h1 style="margin:0 0 12px;font-size:24px;font-weight:400;color:#1a1714;line-height:1.3;">${escapeHtml(STATUS_UPDATE_COPY[data.status]?.heading || `Your order status: ${data.statusLabel}`)}</h1>
          <p style="margin:0 0 24px;font-size:15px;color:#3a3530;line-height:1.7;">${escapeHtml((STATUS_UPDATE_COPY[data.status] || { message: `Your order status is now ${data.statusLabel}.` }).message)}</p>

          <div style="margin:0 0 24px;padding:22px;background:#faf8f5;border-left:3px solid #d4c5a0;">
            <p style="margin:0 0 4px;font-size:10px;letter-spacing:2px;color:#9a8a72;text-transform:uppercase;">Order Reference</p>
            <p style="margin:0;font-size:20px;color:#1a1714;letter-spacing:2px;">${escapeHtml(data.orderNumber)}</p>
            <p style="margin:12px 0 0;font-size:13px;color:#3a3530;"><strong>Status:</strong> ${escapeHtml(data.statusLabel)}</p>
            ${data.trackingNumber ? `<p style="margin:6px 0 0;font-size:13px;color:#3a3530;"><strong>Tracking number:</strong> ${escapeHtml(data.trackingNumber)}</p>` : ''}
            ${data.estimatedDelivery ? `<p style="margin:6px 0 0;font-size:13px;color:#3a3530;"><strong>Estimated delivery:</strong> ${escapeHtml(data.estimatedDelivery)}</p>` : ''}
            ${data.note ? `<p style="margin:12px 0 0;font-size:13px;color:#6a6560;line-height:1.6;"><strong>Note:</strong> ${escapeHtml(data.note)}</p>` : ''}
          </div>

          <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px;">
            <tr><td align="center">
              <a href="${trackingUrl}" style="display:inline-block;padding:14px 28px;background:#1a1714;color:#f5f0e8;font-size:12px;letter-spacing:2px;text-transform:uppercase;text-decoration:none;">Track Your Order</a>
            </td></tr>
          </table>
          <p style="margin:14px 0 0;font-size:12px;color:#6a6560;text-align:center;">Use your order number and checkout email on the tracking page.</p>
        </td></tr>
        <tr><td style="padding:28px 40px;background:#1a1714;text-align:center;">
          <img src="${SITE_URL}/images/brand/wordmark-gold.png" width="130" alt="AMAPELS" style="display:block;margin:0 auto 10px;width:130px;max-width:100%;height:auto;" />
          <p style="margin:0;font-size:11px;color:#9a8a72;letter-spacing:2px;">Abuja, Nigeria</p>
          <p style="margin:10px 0 0;font-size:10px;color:#6a6560;">Questions? Reply to this email or write to ${escapeHtml(REPLY_TO)}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

function buildStatusUpdateText(data: OrderStatusUpdateData): string {
  const copy = STATUS_UPDATE_COPY[data.status]
  return [
    `Dear ${data.customerName},`,
    '',
    `${copy?.heading || `Order update: ${data.statusLabel}`}`,
    copy?.message || `Your order status is now ${data.statusLabel}.`,
    '',
    `Order reference: ${data.orderNumber}`,
    `Status: ${data.statusLabel}`,
    ...(data.trackingNumber ? [`Tracking number: ${data.trackingNumber}`] : []),
    ...(data.estimatedDelivery ? [`Estimated delivery: ${data.estimatedDelivery}`] : []),
    ...(data.note ? [`Note: ${data.note}`] : []),
    '',
    `Track your order: ${SITE_URL}/track-order?ref=${encodeURIComponent(data.orderNumber)}`,
    '',
    'AMAPELS — Abuja, Nigeria',
    `Questions? Reply to this email or write to ${REPLY_TO}`,
  ].join('\n')
}

/** Email the customer when an admin changes fulfilment status. Never throws. */
export async function sendOrderStatusUpdate(
  data: OrderStatusUpdateData
): Promise<EmailResult> {
  if (!data.customerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.customerEmail)) {
    return { sent: false, skipped: true, reason: 'Invalid customer email address' }
  }

  const copy = STATUS_UPDATE_COPY[data.status]
  const subject = copy
    ? `Your AMAPELS order ${data.orderNumber} ${copy.subject}`
    : `Your AMAPELS order ${data.orderNumber} — ${data.statusLabel}`

  const result = await deliverEmail({
    to: data.customerEmail,
    subject,
    html: buildStatusUpdateHtml(data),
    text: buildStatusUpdateText(data),
  })

  if (result.sent) {
    console.log(`Order status email (${data.status}) sent for ${data.orderNumber} via ${result.provider}`)
  } else if (!result.skipped) {
    console.error(`Order status email (${data.status}) not sent for ${data.orderNumber}:`, result.reason || 'unknown reason')
  }
  return result
}
