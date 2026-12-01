'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'framer-motion'
import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'

/**
 * TEMPORARY festive hero for the homepage.
 *
 * All placeholder copy lives in `christmasSlides` below — swap the eyebrow,
 * headline, description and deadline lines for the final client copy when it
 * arrives. To remove the hero entirely, flip CHRISTMAS_HERO_ENABLED to false in
 * src/app/page.tsx (the original hero is kept as a fallback) and delete this file.
 */
const SLIDE_DURATION_MS = 6500

// TODO(festive): replace placeholder taglines + delivery deadlines with final copy.
const christmasSlides = [
  {
    headline: 'Made to',
    accent: 'shine this season.',
    description: 'From Christmas dinner to the last owambe of the year — pieces that keep up with you.',
    deadline: 'Order early for Christmas delivery',
    cta: 'Shop the festive edit',
    href: '/shop',
    image: '/images/christmas-burgundy.webp',
    mobileImage: '/images/christmas-burgundy-mobile.webp',
    position: 'center center',
  },
  {
    headline: 'Under the tree,',
    accent: 'worn all year.',
    description: 'Silver, pearls and little luxuries they will reach for long after the decorations come down.',
    deadline: 'Beautifully packed, ready to give',
    cta: 'Explore the gift guide',
    href: '/gift-guide',
    image: '/images/christmas-silver.webp',
    mobileImage: '/images/christmas-silver-mobile.webp',
    position: 'center center',
  },
  {
    headline: 'Small details,',
    accent: 'big glow.',
    description: 'Layered gold, good lighting and the kind of confidence that lasts past December.',
    deadline: 'Order early for Christmas delivery',
    cta: 'Shop gold pieces',
    href: '/shop?finish=gold',
    image: '/images/christmas-gold.webp',
    mobileImage: '/images/christmas-gold-mobile.webp',
    position: 'center center',
  },
  {
    headline: 'Little luxuries,',
    accent: 'big feeling.',
    description: 'Gold that stays with you — from Christmas morning to every ordinary day after.',
    deadline: 'Won’t tarnish. Won’t fade. Won’t disappoint.',
    cta: 'Shop gold pieces',
    href: '/shop?finish=gold',
    image: '/images/christmas-closeup.webp',
    mobileImage: '/images/christmas-closeup-mobile.webp',
    position: 'center center',
  },
] as const

const ease = [0.22, 1, 0.36, 1] as const

export default function ChristmasHero() {
  const [activeSlide, setActiveSlide] = useState(0)
  const prefersReducedMotion = useReducedMotion()
  const slide = christmasSlides[activeSlide]

  // Advancing by timeout (rather than interval) means clicking a dot restarts
  // the clock, so a slide always gets its full time on screen.
  useEffect(() => {
    if (prefersReducedMotion) return
    const timer = window.setTimeout(() => {
      setActiveSlide((current) => (current + 1) % christmasSlides.length)
    }, SLIDE_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [activeSlide, prefersReducedMotion])

  // Initial/transform values stay static so server and client render the same
  // markup; MotionConfig below handles reduced-motion at animation time.
  const line = {
    hidden: { opacity: 0, y: 16 },
    visible: {
      opacity: 1,
      y: 0,
      transition: { duration: prefersReducedMotion ? 0.15 : 0.55, ease },
    },
  }

  return (
    <MotionConfig reducedMotion="user">
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: prefersReducedMotion ? 0.15 : 0.7, ease }}
      className="relative flex min-h-[calc(100svh-3.5rem-env(safe-area-inset-top))] items-center overflow-hidden bg-[#28190f] px-5 py-8 text-white sm:px-10 sm:py-10 lg:min-h-[calc(100svh-4.375rem-env(safe-area-inset-top))] lg:px-[8vw]"
    >
      <div aria-hidden="true" className="absolute inset-0">
        <AnimatePresence initial={false} mode="sync">
          <motion.div
            key={slide.image}
            className="absolute inset-0"
            initial={{ opacity: 1, scale: 1.035 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              opacity: { duration: prefersReducedMotion ? 0.15 : 0.8 },
              scale: { duration: prefersReducedMotion ? 0 : 7.2, ease: 'linear' },
            }}
          >
            <picture className="absolute inset-0 block">
              <source media="(max-width: 767px)" srcSet={slide.mobileImage} />
              <Image
                src={slide.image}
                alt=""
                fill
                priority={activeSlide === 0}
                fetchPriority={activeSlide === 0 ? 'high' : 'auto'}
                sizes="100vw"
                quality={88}
                style={{ objectPosition: slide.position }}
                className="object-cover"
              />
            </picture>
          </motion.div>
        </AnimatePresence>
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(20,14,10,0.58)_0%,rgba(20,14,10,0.4)_42%,rgba(20,14,10,0.08)_100%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(0deg,rgba(20,14,10,0.3)_0%,transparent_52%)]" />
        {/* Christmas red and green, kept soft so the brand palette still leads. */}
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_12%_18%,rgba(178,42,42,0.18),transparent_48%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_88%_78%,rgba(34,110,70,0.2),transparent_48%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_78%_24%,rgba(232,194,126,0.08),transparent_55%)]" />
      </div>

      <motion.div
        key={activeSlide}
        initial="hidden"
        animate="visible"
        variants={{ hidden: {}, visible: { transition: { staggerChildren: prefersReducedMotion ? 0 : 0.08 } } }}
        className="relative z-10 w-full min-w-0 max-w-[570px] -translate-y-6 sm:-translate-y-8 lg:translate-y-0"
      >
          <motion.span
            variants={line}
            aria-hidden="true"
            className="mb-5 block h-[2px] w-10 rounded-full bg-[linear-gradient(90deg,#e2564b_0%,#2f8f5b_100%)] sm:mb-7"
          />
          <motion.h1 variants={line} className="text-balance font-serif text-[clamp(2rem,9vw,3.5rem)] font-light leading-[0.98] tracking-[-0.035em] lg:text-[clamp(2.5rem,5vw,4rem)]">
            {slide.headline}<br /> <span className="text-[#e8cc91]">{slide.accent}</span>
          </motion.h1>
          <motion.p variants={line} className="mt-5 max-w-[480px] text-sm leading-7 text-white/75 sm:mt-7 sm:text-base sm:leading-8">
            {slide.description}
          </motion.p>
          <motion.p variants={line} className="mt-5 text-[9px] font-medium uppercase tracking-[0.2em] text-[#b9dfc4] sm:mt-7 sm:text-[10px]">
            {slide.deadline}
          </motion.p>
          <motion.div variants={line}>
            <Link href={slide.href} className="group mt-7 inline-flex min-h-12 items-center gap-4 bg-[#e8c27e] px-6 text-[9px] font-medium uppercase tracking-[0.18em] text-[#24170e] transition-colors hover:bg-[#f1d49f] sm:mt-9 sm:text-[10px]">
              {slide.cta} <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" />
            </Link>
          </motion.div>
      </motion.div>

      <div className="absolute bottom-20 left-5 z-10 flex items-center gap-1 sm:left-10 lg:bottom-8 lg:left-[8vw]" aria-label="Festive slides">
        {christmasSlides.map((item, index) => (
          <button
            key={item.image}
            type="button"
            aria-label={`Show festive slide ${index + 1}`}
            aria-current={index === activeSlide}
            onClick={() => setActiveSlide(index)}
            className="group flex h-6 items-center"
          >
            <span
              aria-hidden="true"
              className={`block h-[2px] rounded-full transition-all ${index === activeSlide ? 'w-8 bg-[linear-gradient(90deg,#e2564b_0%,#2f8f5b_100%)]' : 'w-4 bg-white/40 group-hover:bg-white/70'}`}
            />
          </button>
        ))}
      </div>
    </motion.div>
    </MotionConfig>
  )
}
