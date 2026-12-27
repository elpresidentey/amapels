// System health checking and validation utilities

interface HealthCheck {
  name: string
  status: 'pass' | 'fail' | 'warn'
  message: string
  details?: any
}

interface SystemHealthReport {
  overall: 'healthy' | 'degraded' | 'unhealthy'
  checks: HealthCheck[]
  timestamp: string
}

// Environment validation
export async function validateEnvironment(): Promise<HealthCheck[]> {
  const checks: HealthCheck[] = []

  checks.push({
    name: 'Session Signing Secret',
    status: process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32 ? 'pass' : 'fail',
    message: process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32
      ? 'Session signing secret configured'
      : 'JWT_SECRET is missing or too short (minimum 32 characters)',
  })

  checks.push({
    name: 'Supabase Service Role',
    status: process.env.SUPABASE_SERVICE_ROLE_KEY ? 'pass' : 'fail',
    message: process.env.SUPABASE_SERVICE_ROLE_KEY
      ? 'Server-side Supabase key configured'
      : 'Missing SUPABASE_SERVICE_ROLE_KEY environment variable',
  })

  // Check Bachs configuration
  const bachsApiKey = process.env.BACHS_API_KEY
  const bachsWebhookSecret = process.env.BACHS_WEBHOOK_SECRET

  if (!bachsApiKey) {
    checks.push({
      name: 'Bachs API Key',
      status: 'fail',
      message: 'Missing BACHS_API_KEY environment variable'
    })
  } else if (!bachsApiKey.startsWith('sk_sandbox_') && !bachsApiKey.startsWith('sk_live_')) {
    checks.push({
      name: 'Bachs API Key',
      status: 'fail',
      message: 'BACHS_API_KEY must start with sk_sandbox_ or sk_live_'
    })
  } else {
    checks.push({
      name: 'Bachs API Key',
      status: 'pass',
      message: `Bachs ${bachsApiKey.startsWith('sk_sandbox_') ? 'sandbox' : 'live'} key configured`
    })
  }

  if (!bachsWebhookSecret) {
    checks.push({
      name: 'Bachs Webhook Secret',
      status: 'warn',
      message: 'Missing BACHS_WEBHOOK_SECRET; webhook deliveries cannot be verified'
    })
  } else {
    checks.push({
      name: 'Bachs Webhook Secret',
      status: 'pass',
      message: 'Bachs webhook signing secret configured'
    })
  }

  // Check email delivery configuration (sign-in codes and order emails)
  const hasGmail = Boolean(process.env.GMAIL_APP_PASSWORD?.trim())
  const resendKey = process.env.RESEND_API_KEY?.trim()
  if (hasGmail || resendKey) {
    checks.push({
      name: 'Email Delivery',
      status: 'pass',
      message: hasGmail ? 'Gmail SMTP email configured' : 'Resend email configured',
    })
  } else {
    checks.push({
      name: 'Email Delivery',
      status: 'warn',
      message: 'No email provider configured; sign-in codes and order confirmations will be skipped',
    })
  }

  return checks
}

// Network connectivity check
export async function checkNetworkConnectivity(): Promise<HealthCheck> {
  try {
    // Check if we can reach a reliable endpoint
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 5000)

    const response = await fetch('https://www.google.com/favicon.ico', {
      method: 'HEAD',
      signal: controller.signal,
      mode: 'no-cors'
    })

    clearTimeout(timeoutId)

    return {
      name: 'Network Connectivity',
      status: 'pass',
      message: 'Internet connection available'
    }
  } catch (error) {
    return {
      name: 'Network Connectivity',
      status: 'fail',
      message: 'No internet connection detected',
      details: error instanceof Error ? error.message : 'Unknown network error'
    }
  }
}

// Bachs service availability check
export async function checkBachsService(): Promise<HealthCheck> {
  const apiKey = process.env.BACHS_API_KEY?.trim()
  const baseUrl = process.env.BACHS_API_BASE_URL?.trim() ||
    (apiKey?.startsWith('sk_live_') ? 'https://api.bachs.io' : 'https://sandbox-api.bachs.io')

  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 10000)

    const response = await fetch(`${baseUrl}/v1/products`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: controller.signal,
    })

    clearTimeout(timeoutId)

    if (response.ok || response.status === 401) {
      // 401 is expected without a key, but the service is reachable.
      return {
        name: 'Bachs Service',
        status: 'pass',
        message: 'Bachs API is reachable'
      }
    } else {
      return {
        name: 'Bachs Service',
        status: 'warn',
        message: `Bachs API returned status ${response.status}`,
        details: { status: response.status, statusText: response.statusText }
      }
    }
  } catch (error) {
    return {
      name: 'Bachs Service',
      status: 'fail',
      message: 'Cannot reach Bachs API',
      details: error instanceof Error ? error.message : 'Unknown error'
    }
  }
}

// Browser compatibility check
export function checkBrowserCompatibility(): HealthCheck {
  const issues: string[] = []

  // Check for required features
  if (typeof window === 'undefined') {
    return {
      name: 'Browser Compatibility',
      status: 'pass',
      message: 'Running in server environment'
    }
  }

  if (!window.localStorage) {
    issues.push('localStorage not available')
  }

  if (!window.fetch) {
    issues.push('fetch API not available')
  }

  if (!window.Promise) {
    issues.push('Promise support not available')
  }

  if (!Array.prototype.find) {
    issues.push('Array.find not supported')
  }

  // Check for Payment Request API (optional)
  const hasPaymentRequest = 'PaymentRequest' in window
  
  if (issues.length === 0) {
    return {
      name: 'Browser Compatibility',
      status: 'pass',
      message: `Browser compatible${hasPaymentRequest ? ' with Payment Request API' : ''}`,
      details: {
        userAgent: navigator.userAgent,
        hasPaymentRequest
      }
    }
  } else {
    return {
      name: 'Browser Compatibility',
      status: 'fail',
      message: 'Browser compatibility issues detected',
      details: { issues }
    }
  }
}

// Local storage availability and quota check
export function checkLocalStorage(): HealthCheck {
  if (typeof window === 'undefined') {
    return {
      name: 'Local Storage',
      status: 'pass',
      message: 'Running in server environment'
    }
  }

  try {
    const testKey = '__storage_test__'
    const testValue = 'test'
    
    localStorage.setItem(testKey, testValue)
    const retrieved = localStorage.getItem(testKey)
    localStorage.removeItem(testKey)

    if (retrieved !== testValue) {
      return {
        name: 'Local Storage',
        status: 'fail',
        message: 'localStorage read/write test failed'
      }
    }

    // Estimate available space (rough estimate)
    let estimate = 0
    try {
      if ('storage' in navigator && 'estimate' in navigator.storage) {
        navigator.storage.estimate().then(estimate => {
          console.log('Storage estimate:', estimate)
        }).catch(() => {
          // Ignore errors in storage estimation
        })
      }
    } catch {
      // Storage estimation not available
    }

    return {
      name: 'Local Storage',
      status: 'pass',
      message: 'localStorage working correctly',
      details: { hasQuotaAPI: 'storage' in navigator }
    }
  } catch (error) {
    return {
      name: 'Local Storage',
      status: 'fail',
      message: 'localStorage not accessible',
      details: error instanceof Error ? error.message : 'Unknown error'
    }
  }
}

// Database connectivity check (server-side only)
export async function checkDatabaseConnectivity(): Promise<HealthCheck> {
  try {
    const response = await fetch('/api/orders?limit=1', {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' }
    })

    if (response.ok) {
      return {
        name: 'Database Connectivity',
        status: 'pass',
        message: 'Database connection working'
      }
    } else if (response.status >= 500) {
      return {
        name: 'Database Connectivity',
        status: 'fail',
        message: 'Database connection failed',
        details: { status: response.status }
      }
    } else {
      return {
        name: 'Database Connectivity',
        status: 'warn',
        message: 'Database accessible but query failed',
        details: { status: response.status }
      }
    }
  } catch (error) {
    return {
      name: 'Database Connectivity',
      status: 'fail',
      message: 'Cannot connect to database API',
      details: error instanceof Error ? error.message : 'Unknown error'
    }
  }
}

// Comprehensive system health check
export async function performSystemHealthCheck(): Promise<SystemHealthReport> {
  const checks: HealthCheck[] = []

  // Run all checks
  checks.push(...await validateEnvironment())
  checks.push(await checkNetworkConnectivity())
  checks.push(await checkBachsService())
  checks.push(checkBrowserCompatibility())
  checks.push(checkLocalStorage())
  
  // Only check database on client side through API
  if (typeof window !== 'undefined') {
    checks.push(await checkDatabaseConnectivity())
  }

  // Determine overall health
  const failedChecks = checks.filter(check => check.status === 'fail')
  const warnChecks = checks.filter(check => check.status === 'warn')

  let overall: 'healthy' | 'degraded' | 'unhealthy'
  if (failedChecks.length === 0) {
    overall = warnChecks.length === 0 ? 'healthy' : 'degraded'
  } else {
    overall = 'unhealthy'
  }

  return {
    overall,
    checks,
    timestamp: new Date().toISOString()
  }
}

// Utility to get critical system errors that would prevent checkout
export function getCriticalErrors(healthReport: SystemHealthReport): string[] {
  const criticalErrors: string[] = []

  healthReport.checks.forEach(check => {
    if (check.status === 'fail') {
      switch (check.name) {
        case 'Bachs API Key':
        case 'Network Connectivity':
        case 'Bachs Service':
          criticalErrors.push(check.message)
          break
        case 'Browser Compatibility':
          criticalErrors.push('Your browser is not compatible with our checkout system')
          break
        case 'Local Storage':
          criticalErrors.push('Cart functionality is not available in your browser')
          break
      }
    }
  })

  return criticalErrors
}

// Export types for use in components
export type { HealthCheck, SystemHealthReport }
