// Browser side of the Bachs overlay checkout.
// The page only receives a checkout_url from our server; no API key is involved.

export interface BachsEvent {
  type: string
  data?: any
}

interface BachsSdk {
  Initialize: (options: {
    onEvent?: (event: BachsEvent) => void
    baseUrl?: string
  }) => BachsSdk
  Checkout: {
    open: (options: {
      checkoutUrl: string
      onEvent?: (event: BachsEvent) => void
      options?: { showCloseButton?: boolean; autoCloseOnComplete?: boolean }
    }) => Promise<void>
    close: () => void
    isOpen: () => boolean
  }
}

declare global {
  interface Window {
    Bachs?: BachsSdk
  }
}

const SCRIPT_URL = 'https://checkout.bachs.io/bachs.js'
const SCRIPT_ATTRIBUTE = 'data-bachs-sdk'

let loading: Promise<BachsSdk> | null = null
let initializedOrigin: string | null = null

export function loadBachsSdk(): Promise<BachsSdk> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Bachs can only load in the browser'))
  }

  if (window.Bachs?.Checkout) {
    return Promise.resolve(window.Bachs)
  }

  if (loading) return loading

  loading = new Promise<BachsSdk>((resolve, reject) => {
    // Remove a stale/failed script so a retry starts clean.
    document.querySelectorAll(`script[${SCRIPT_ATTRIBUTE}]`).forEach((node) => node.remove())

    const script = document.createElement('script')
    script.src = SCRIPT_URL
    script.async = true
    script.setAttribute(SCRIPT_ATTRIBUTE, 'true')

    script.onload = () => {
      if (window.Bachs?.Checkout) {
        resolve(window.Bachs)
      } else {
        reject(new Error('Payment window loaded but did not start correctly'))
      }
    }

    script.onerror = () => {
      reject(new Error('Could not load the secure payment window'))
    }

    document.head.appendChild(script)
  }).catch((error) => {
    loading = null
    throw error
  })

  return loading
}

/**
 * Open a hosted Bachs checkout in the overlay.
 * The session URL carries its own environment (sandbox or live), so the same
 * client works in both; its origin is what the overlay validates against.
 */
export async function openBachsCheckout(
  checkoutUrl: string,
  onEvent: (event: BachsEvent) => void
): Promise<void> {
  const sdk = await loadBachsSdk()
  const origin = new URL(checkoutUrl).origin

  if (initializedOrigin !== origin) {
    sdk.Initialize({ baseUrl: origin })
    initializedOrigin = origin
  }

  await sdk.Checkout.open({ checkoutUrl, onEvent })
}
