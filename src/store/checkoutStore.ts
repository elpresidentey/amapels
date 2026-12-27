import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { normalizeState, type DeliveryOptionCode } from '@/lib/delivery'
import {
  MAX_AREA_LENGTH,
  MAX_GIFT_NOTE_LENGTH,
  MAX_LANDMARK_LENGTH,
  MAX_STREET_LENGTH,
  createCheckoutToken,
  emailIsValid,
  isValidCheckoutToken,
  phoneIsValid,
} from '@/lib/checkoutRules'

export const CHECKOUT_STEP_COUNT = 4

export interface ContactData {
  name: string
  email: string
  phone: string
}

export interface ShippingData {
  street: string
  area: string
  state: string
  landmark: string
  postalCode: string
  country: string
}

export interface RecipientData {
  isGift: boolean
  name: string
  phone: string
  giftNote: string
}

interface CheckoutStore {
  currentStep: number
  contact: ContactData
  shippingData: ShippingData
  recipient: RecipientData
  deliveryOption: DeliveryOptionCode | null
  /** Opaque token for this checkout attempt; a new attempt supersedes older pending orders. */
  checkoutToken: string
  loading: boolean
  errors: Record<string, string>

  // Actions
  setStep: (step: number) => void
  nextStep: () => void
  prevStep: () => void
  updateContact: (data: Partial<ContactData>) => void
  updateShipping: (data: Partial<ShippingData>) => void
  updateRecipient: (data: Partial<RecipientData>) => void
  setDeliveryOption: (option: DeliveryOptionCode | null) => void
  setLoading: (loading: boolean) => void
  setErrors: (errors: Record<string, string>) => void
  setFieldError: (field: string, message: string) => void
  clearErrors: () => void
  clearFieldError: (field: string) => void
  resetCheckout: () => void
  ensureCheckoutToken: () => string

  // Validation
  validateContact: () => boolean
  validateAddress: () => boolean
  validateRecipient: () => boolean
  validateOption: () => boolean
}

const initialContact: ContactData = { name: '', email: '', phone: '' }

const initialShippingData: ShippingData = {
  street: '',
  area: '',
  state: '',
  landmark: '',
  postalCode: '',
  country: 'Nigeria',
}

const initialRecipient: RecipientData = {
  isGift: false,
  name: '',
  phone: '',
  giftNote: '',
}

const safeLocalStorage = {
  getItem: (name: string) => {
    try {
      if (typeof window === 'undefined') return null
      return localStorage.getItem(name)
    } catch {
      return null
    }
  },
  setItem: (name: string, value: string) => {
    try {
      if (typeof window === 'undefined') return
      localStorage.setItem(name, value)
    } catch {
      // Storage unavailable (private mode) — checkout still works in memory.
    }
  },
  removeItem: (name: string) => {
    try {
      if (typeof window === 'undefined') return
      localStorage.removeItem(name)
    } catch {
      // Ignore
    }
  },
}

function contactErrors(contact: ContactData): Record<string, string> {
  const errors: Record<string, string> = {}
  if (contact.name.trim().length < 2) errors.name = 'Please enter your full name'
  if (!contact.email.trim()) errors.email = 'Email is required'
  else if (!emailIsValid(contact.email.trim())) errors.email = 'Please enter a valid email address'
  if (!contact.phone.trim()) errors.phone = 'Phone number is required'
  else if (!phoneIsValid(contact.phone.trim())) {
    errors.phone = 'Enter a valid Nigerian phone number (e.g. 08031234567)'
  }
  return errors
}

function addressErrors(shipping: ShippingData): Record<string, string> {
  const errors: Record<string, string> = {}
  if (shipping.street.trim().length < 3) errors.street = 'Street address is required'
  else if (shipping.street.trim().length > MAX_STREET_LENGTH) errors.street = 'Street address is too long'
  if (shipping.area.trim().length < 2) errors.area = 'Area or locality is required'
  else if (shipping.area.trim().length > MAX_AREA_LENGTH) errors.area = 'Area is too long'
  if (!shipping.state.trim()) errors.state = 'Please select your state'
  else if (!normalizeState(shipping.state)) errors.state = 'Please select a valid Nigerian state'
  if (shipping.landmark.trim().length > MAX_LANDMARK_LENGTH) errors.landmark = 'Landmark is too long'
  return errors
}

function recipientErrors(recipient: RecipientData): Record<string, string> {
  if (!recipient.isGift) return {}
  const errors: Record<string, string> = {}
  if (recipient.name.trim().length < 2) errors.recipientName = "Recipient's full name is required"
  if (!recipient.phone.trim()) errors.recipientPhone = "Recipient's phone number is required"
  else if (!phoneIsValid(recipient.phone.trim())) {
    errors.recipientPhone = 'Enter a valid Nigerian phone number (e.g. 08031234567)'
  }
  if (recipient.giftNote.length > MAX_GIFT_NOTE_LENGTH) {
    errors.giftNote = `Gift note must be ${MAX_GIFT_NOTE_LENGTH} characters or fewer`
  }
  return errors
}

export const useCheckoutStore = create<CheckoutStore>()(
  persist(
    (set, get) => ({
      currentStep: 1,
      contact: initialContact,
      shippingData: initialShippingData,
      recipient: initialRecipient,
      deliveryOption: null,
      checkoutToken: '',
      loading: false,
      errors: {},

      setStep: (step) =>
        set({ currentStep: Math.min(Math.max(Math.floor(step), 1), CHECKOUT_STEP_COUNT) }),

      nextStep: () =>
        set((state) => ({
          currentStep: Math.min(state.currentStep + 1, CHECKOUT_STEP_COUNT),
        })),

      prevStep: () =>
        set((state) => ({ currentStep: Math.max(state.currentStep - 1, 1) })),

      updateContact: (data) =>
        set((state) => ({
          contact: { ...state.contact, ...data },
          errors: stripErrors(state.errors, Object.keys(data)),
        })),

      updateShipping: (data) =>
        set((state) => ({
          shippingData: { ...state.shippingData, ...data },
          errors: stripErrors(state.errors, Object.keys(data)),
        })),

      updateRecipient: (data) =>
        set((state) => {
          const recipient = { ...state.recipient, ...data }
          const cleared: string[] = []
          if ('name' in data) cleared.push('recipientName')
          if ('phone' in data) cleared.push('recipientPhone')
          if ('giftNote' in data) cleared.push('giftNote')
          if ('isGift' in data) cleared.push('recipientName', 'recipientPhone', 'giftNote')
          return { recipient, errors: stripErrors(state.errors, cleared) }
        }),

      setDeliveryOption: (option) =>
        set((state) => ({
          deliveryOption: option,
          errors: stripErrors(state.errors, ['deliveryOption']),
        })),

      setLoading: (loading) => set({ loading }),

      setErrors: (errors) => set({ errors }),

      setFieldError: (field, message) =>
        set((state) => ({ errors: { ...state.errors, [field]: message } })),

      clearErrors: () => set({ errors: {} }),

      clearFieldError: (field) =>
        set((state) => ({ errors: stripErrors(state.errors, [field]) })),

      resetCheckout: () =>
        set({
          currentStep: 1,
          contact: initialContact,
          shippingData: initialShippingData,
          recipient: initialRecipient,
          deliveryOption: null,
          checkoutToken: '',
          loading: false,
          errors: {},
        }),

      ensureCheckoutToken: () => {
        const existing = get().checkoutToken
        if (isValidCheckoutToken(existing)) return existing
        const token = createCheckoutToken()
        set({ checkoutToken: token })
        return token
      },

      validateContact: () => {
        const own = contactErrors(get().contact)
        const errors = { ...stripErrors(get().errors, ['name', 'email', 'phone']), ...own }
        set({ errors })
        return Object.keys(own).length === 0
      },

      validateAddress: () => {
        const state = get().shippingData
        const own = addressErrors(state)
        const errors = {
          ...stripErrors(get().errors, ['street', 'area', 'state', 'landmark']),
          ...own,
        }
        const canonical = normalizeState(state.state)
        if (canonical && canonical !== state.state) {
          set({ shippingData: { ...state, state: canonical }, errors })
        } else {
          set({ errors })
        }
        return Object.keys(own).length === 0
      },

      validateRecipient: () => {
        const own = recipientErrors(get().recipient)
        const errors = {
          ...stripErrors(get().errors, ['recipientName', 'recipientPhone', 'giftNote']),
          ...own,
        }
        set({ errors })
        return Object.keys(own).length === 0
      },

      validateOption: () => {
        const option = get().deliveryOption
        const own: Record<string, string> = {}
        if (option !== 'standard' && option !== 'express') {
          own.deliveryOption = 'Please choose a delivery option'
        }
        const errors = { ...stripErrors(get().errors, ['deliveryOption']), ...own }
        set({ errors })
        return Object.keys(own).length === 0
      },
    }),
    {
      name: 'amapels-checkout',
      storage: createJSONStorage(() => safeLocalStorage),
      partialize: (state) => ({
        contact: state.contact,
        shippingData: state.shippingData,
        recipient: state.recipient,
        deliveryOption: state.deliveryOption,
        checkoutToken: state.checkoutToken,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return
        // Canonicalise any stored state alias (e.g. "Abuja" -> "FCT - Abuja").
        const canonical = normalizeState(state.shippingData?.state || '')
        if (canonical && canonical !== state.shippingData.state) {
          useCheckoutStore.setState({
            shippingData: { ...state.shippingData, state: canonical },
          })
        }
        if (state.deliveryOption !== 'standard' && state.deliveryOption !== 'express') {
          useCheckoutStore.setState({ deliveryOption: null })
        }
      },
    }
  )
)

function stripErrors(
  errors: Record<string, string>,
  keys: string[]
): Record<string, string> {
  if (keys.length === 0) return errors
  let changed = false
  const next = { ...errors }
  for (const key of keys) {
    if (key in next) {
      delete next[key]
      changed = true
    }
  }
  return changed ? next : errors
}
