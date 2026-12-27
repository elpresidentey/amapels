import { Truck, Clock, Shield, RotateCcw, Package, MapPin } from 'lucide-react'
import { pageMetadata } from '@/lib/seo'

export const metadata = pageMetadata({
  title: 'Shipping & Returns',
  description:
    'AMAPELS delivery across Nigeria — delivery fees and timelines by state, standard and express options, secure packaging and a straightforward returns policy.',
  path: '/shipping-returns',
})

export default function ShippingReturnsPage() {
  const shippingOptions = [
    {
      method: 'Standard Delivery',
      time: '1–8 days by zone',
      cost: 'Priced by zone',
      description:
        'Reliable tracked delivery to your state. The exact fee and delivery window are shown at checkout before you pay.',
      icon: Truck,
    },
    {
      method: 'Express Delivery',
      time: 'Same day – 5 days by zone',
      cost: 'Priced by zone',
      description:
        'Priority handling for urgent orders where express is available for your state. Shown alongside standard at checkout.',
      icon: Clock,
    },
    {
      method: 'Gift Delivery',
      time: 'Same delivery windows',
      cost: 'No extra fee',
      description:
        'Send your order with a separate recipient name, phone and gift note. Packing slips never show prices.',
      icon: Package,
    },
  ]

  const locations = [
    {
      zone: 'Abuja (FCT)',
      states: 'FCT - Abuja',
      standard: 'Standard: 1–2 days',
      express: 'Express: same day – 1 day',
    },
    {
      zone: 'Nearby states',
      states: 'Lagos, Ogun, Oyo, Osun, Ekiti, Ondo, Nasarawa, Niger, Kogi, Kaduna, Kwara, Benue, Plateau',
      standard: 'Standard: 2–4 days',
      express: 'Express: 1–2 days',
    },
    {
      zone: 'Rest of Nigeria',
      states:
        'Rivers, Delta, Edo, Anambra, Enugu, Ebonyi, Abia, Imo, Akwa Ibom, Cross River, Kano, Katsina, Jigawa, Bauchi, Gombe',
      standard: 'Standard: 3–6 days',
      express: 'Express: 2–3 days',
    },
    {
      zone: 'Remote areas',
      states: 'Borno, Yobe, Adamawa, Taraba, Sokoto, Kebbi, Zamfara, Bayelsa',
      standard: 'Standard: 5–8 days',
      express: 'Express: 3–5 days',
    },
  ]

  return (
    <div className="min-h-screen bg-paper">
      {/* Hero Section */}
      <section className="section-shell pt-12 pb-16 lg:pt-20 lg:pb-24">
        <div className="text-center max-w-4xl mx-auto">
          <h1 className="font-serif text-2xl sm:text-3xl lg:text-4xl font-light text-ink mb-6 lg:mb-8">
            Shipping &amp; Returns
          </h1>
          <p className="text-lg sm:text-xl text-ink/70 leading-relaxed">
            Your AMAPELS jewellery is packed with care and delivered by trusted couriers across
            Nigeria. Delivery fees and timelines are set by delivery zone for your state, and are
            always shown before you pay.
          </p>
        </div>
      </section>

      {/* Zone Pricing Banner */}
      <section className="section-shell pb-16">
        <div className="bg-ink text-on-ink rounded-2xl p-6 lg:p-8 text-center">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-on-ink/10 rounded-full mb-4">
            <Truck size={24} className="text-on-ink" />
          </div>
          <h2 className="font-serif text-xl lg:text-2xl font-light mb-2">
            Delivery priced by state &amp; speed
          </h2>
          <p className="text-on-ink/80 text-sm max-w-2xl mx-auto">
            Enter your delivery state at checkout to see your zone, the exact delivery fee and the
            estimated arrival window for standard or express delivery.
          </p>
        </div>
      </section>

      {/* Shipping Options */}
      <section className="section-shell pb-16 lg:pb-24">
        <div className="text-center mb-12 lg:mb-16">
          <h2 className="font-serif text-2xl lg:text-3xl font-light text-ink mb-4">
            Delivery Options
          </h2>
          <p className="text-ink/70 max-w-2xl mx-auto">
            Choose the delivery speed that works best for you at checkout
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {shippingOptions.map((option, index) => {
            const Icon = option.icon
            return (
              <div
                key={index}
                className="border border-ink/15 rounded-lg p-6 text-center hover:shadow-lg transition-shadow"
              >
                <div className="inline-flex items-center justify-center w-16 h-16 bg-ink/5 rounded-full mb-4">
                  <Icon size={24} className="text-ink" />
                </div>
                <h3 className="font-semibold text-lg text-ink mb-2">{option.method}</h3>
                <p className="text-ink font-medium mb-2">{option.time}</p>
                <p className="text-ink text-xl font-semibold mb-3">{option.cost}</p>
                <p className="text-ink/70 text-sm">{option.description}</p>
              </div>
            )
          })}
        </div>
      </section>

      {/* Delivery Areas */}
      <section className="bg-ink/5 section-shell py-16 lg:py-24">
        <div className="text-center mb-12 lg:mb-16">
          <h2 className="font-serif text-2xl lg:text-3xl font-light text-ink mb-4">
            Delivery Zones
          </h2>
          <p className="text-ink/70 max-w-2xl mx-auto">
            We deliver to all 36 states and the FCT. Delivery fees and timelines depend on the zone
            your state belongs to and the speed you choose at checkout.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          {locations.map((location, index) => (
            <div key={index} className="bg-chrome rounded-lg p-6">
              <div className="flex items-center gap-2 mb-3">
                <MapPin size={16} className="text-ink" />
                <h3 className="font-semibold text-ink">{location.zone}</h3>
              </div>
              <p className="text-ink text-sm font-medium">{location.standard}</p>
              <p className="text-ink text-sm font-medium mb-3">{location.express}</p>
              <p className="text-ink/70 text-xs leading-relaxed">{location.states}</p>
            </div>
          ))}
        </div>
        <p className="text-center text-ink/60 text-xs mt-8 max-w-2xl mx-auto">
          Estimated delivery windows are in business days from dispatch. If we cannot yet deliver
          to your state, checkout will let you know before any payment is taken.
        </p>
      </section>

      {/* Returns Policy */}
      <section className="section-shell py-16 lg:py-24">
        <div className="text-center mb-12 lg:mb-16">
          <h2 className="font-serif text-2xl lg:text-3xl font-light text-ink mb-4">
            Easy Returns
          </h2>
          <p className="text-ink/70 max-w-2xl mx-auto">
            We want you to love your AMAPELS jewellery. If you&apos;re not completely satisfied,
            returns are easy and hassle-free.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          <div className="text-center">
            <div className="inline-flex items-center justify-center w-16 h-16 bg-success-soft rounded-full mb-4">
              <RotateCcw size={24} className="text-success" />
            </div>
            <h3 className="font-semibold text-lg text-ink mb-2">30-Day Returns</h3>
            <p className="text-ink/70 text-sm leading-relaxed">
              Return unworn items in original packaging within 30 days of delivery
            </p>
          </div>

          <div className="text-center">
            <div className="inline-flex items-center justify-center w-16 h-16 bg-info-soft rounded-full mb-4">
              <Shield size={24} className="text-info" />
            </div>
            <h3 className="font-semibold text-lg text-ink mb-2">Free Return Shipping</h3>
            <p className="text-ink/70 text-sm leading-relaxed">
              We cover return shipping costs for orders over ₦30,000
            </p>
          </div>

          <div className="text-center">
            <div className="inline-flex items-center justify-center w-16 h-16 bg-purple-100 rounded-full mb-4">
              <Clock size={24} className="text-purple-600" />
            </div>
            <h3 className="font-semibold text-lg text-ink mb-2">Quick Refunds</h3>
            <p className="text-ink/70 text-sm leading-relaxed">
              Refunds processed within 3-5 business days after we receive your return
            </p>
          </div>
        </div>
      </section>

      {/* Return Process */}
      <section className="bg-chrome text-ink section-shell py-16 lg:py-24">
        <div className="text-center mb-12 lg:mb-16">
          <h2 className="font-serif text-2xl lg:text-3xl font-light mb-4">How to Return</h2>
          <p className="text-ink/80 max-w-2xl mx-auto">
            Follow these simple steps to return your order
          </p>
        </div>

        <div className="max-w-4xl mx-auto">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            <div className="text-center">
              <div className="inline-flex items-center justify-center w-12 h-12 bg-ink/10 rounded-full text-ink font-bold mb-4">
                1
              </div>
              <h3 className="font-semibold text-ink mb-2">Contact Us</h3>
              <p className="text-ink/70 text-sm">
                Email us at amapelsng@gmail.com with your order number
              </p>
            </div>

            <div className="text-center">
              <div className="inline-flex items-center justify-center w-12 h-12 bg-ink/10 rounded-full text-ink font-bold mb-4">
                2
              </div>
              <h3 className="font-semibold text-ink mb-2">Get Return Label</h3>
              <p className="text-ink/70 text-sm">
                We&apos;ll send you a prepaid return shipping label
              </p>
            </div>

            <div className="text-center">
              <div className="inline-flex items-center justify-center w-12 h-12 bg-ink/10 rounded-full text-ink font-bold mb-4">
                3
              </div>
              <h3 className="font-semibold text-ink mb-2">Pack &amp; Ship</h3>
              <p className="text-ink/70 text-sm">
                Package items in original packaging and ship back to us
              </p>
            </div>

            <div className="text-center">
              <div className="inline-flex items-center justify-center w-12 h-12 bg-ink/10 rounded-full text-ink font-bold mb-4">
                4
              </div>
              <h3 className="font-semibold text-ink mb-2">Get Refund</h3>
              <p className="text-ink/70 text-sm">
                Receive your refund once we process the returned item
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Packaging & Security */}
      <section className="section-shell py-16 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 items-center">
          <div>
            <h2 className="font-serif text-2xl lg:text-3xl font-light text-ink mb-6">
              Secure &amp; Beautiful Packaging
            </h2>
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <Shield size={20} className="text-ink mt-1 flex-shrink-0" />
                <div>
                  <h3 className="font-medium text-ink mb-1">Tamper-Proof Security</h3>
                  <p className="text-ink/70 text-sm">
                    All packages are sealed with security tape and tracking enabled
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Package size={20} className="text-ink mt-1 flex-shrink-0" />
                <div>
                  <h3 className="font-medium text-ink mb-1">Protective Packaging</h3>
                  <p className="text-ink/70 text-sm">
                    Jewellery arrives in cushioned boxes with anti-tarnish protection
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Truck size={20} className="text-ink mt-1 flex-shrink-0" />
                <div>
                  <h3 className="font-medium text-ink mb-1">Insured Delivery</h3>
                  <p className="text-ink/70 text-sm">
                    All shipments are fully insured and require signature upon delivery
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-ink/5 rounded-2xl p-8">
            <h3 className="font-serif text-xl font-light text-ink mb-4">
              Need Help with Your Order?
            </h3>
            <p className="text-ink/70 text-sm leading-relaxed mb-6">
              Our customer care team is here to help with any shipping or return questions. Contact
              us for order updates, delivery tracking, or return assistance.
            </p>
            <div className="space-y-3 text-sm">
              <div className="flex items-center gap-3">
                <span className="text-ink/60">Email:</span>
                <a href="mailto:amapelsng@gmail.com" className="text-ink hover:text-ink">
                  amapelsng@gmail.com
                </a>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-ink/60">Phone:</span>
                <a href="tel:+2348161238148" className="text-ink hover:text-ink">
                  0816 123 8148
                </a>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-ink/60">Hours:</span>
                <span className="text-ink">Mon-Sat 9AM-6PM WAT</span>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
