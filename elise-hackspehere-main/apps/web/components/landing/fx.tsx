'use client'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'
import Lenis from 'lenis'
import { useEffect } from 'react'

/** Reduced motion from the device or from Pengaturan → Animasi. */
export const motionReduced = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce'

/**
 * Landing motion, driven by data attributes so the page itself stays a server component:
 *  data-split        headline lines slide up out of a mask when they enter
 *  data-fade         a block fades and rises in (children of data-stagger animate one after another)
 *  data-pixels       pixel band: squares appear while the band scrolls through
 *  data-draw         svg paths draw themselves in
 *  data-tone         section tone under the fixed header ("light" turns the header cobalt)
 * Nothing runs under reduced motion: the page is fully readable without it.
 */
export function LandingFX() {
  useEffect(() => {
    if (motionReduced()) return
    gsap.registerPlugin(ScrollTrigger, SplitText)

    const lenis = new Lenis({ lerp: 0.1 })
    lenis.on('scroll', ScrollTrigger.update)
    const tick = (t: number) => lenis.raf(t * 1000)
    gsap.ticker.add(tick)
    gsap.ticker.lagSmoothing(0)

    const ctx = gsap.context(() => {
      for (const el of gsap.utils.toArray<HTMLElement>('[data-split]')) {
        const split = SplitText.create(el, { type: 'lines', mask: 'lines', linesClass: 'pb-[0.2em] -mb-[0.12em]' })
        gsap.from(split.lines, {
          yPercent: 110,
          duration: 1.1,
          ease: 'expo.out',
          stagger: 0.09,
          scrollTrigger: { trigger: el, start: 'top 88%' },
        })
      }
      for (const el of gsap.utils.toArray<HTMLElement>('[data-fade]'))
        gsap.from(el, { y: 40, opacity: 0, duration: 1, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 90%' } })
      for (const el of gsap.utils.toArray<HTMLElement>('[data-stagger]'))
        gsap.from(el.children, {
          y: 50,
          opacity: 0,
          duration: 0.9,
          ease: 'power3.out',
          stagger: 0.08,
          scrollTrigger: { trigger: el, start: 'top 85%' },
        })
      for (const svg of gsap.utils.toArray<SVGElement>('[data-pixels]')) {
        const cells = gsap.utils.shuffle(Array.from(svg.querySelectorAll('rect[data-cell]')))
        gsap.from(cells, {
          opacity: 0,
          ease: 'none',
          stagger: { each: 0.02 },
          scrollTrigger: { trigger: svg, start: 'top bottom', end: 'bottom 55%', scrub: true },
        })
      }
      for (const p of gsap.utils.toArray<SVGPathElement>('[data-draw] path')) {
        const len = p.getTotalLength()
        gsap.fromTo(
          p,
          { strokeDasharray: len, strokeDashoffset: len },
          {
            strokeDashoffset: 0,
            ease: 'none',
            scrollTrigger: { trigger: p.closest('section') ?? p, start: 'top 75%', end: 'center 40%', scrub: 1 },
          },
        )
      }
      const header = document.querySelector<HTMLElement>('[data-site-header]')
      for (const section of gsap.utils.toArray<HTMLElement>('[data-tone]'))
        ScrollTrigger.create({
          trigger: section,
          start: 'top 40px',
          end: 'bottom 40px',
          onToggle: self => {
            if (self.isActive && header && section.dataset.tone) header.dataset.tone = section.dataset.tone
          },
        })
    })

    ScrollTrigger.refresh()

    return () => {
      ctx.revert()
      gsap.ticker.remove(tick)
      lenis.destroy()
    }
  }, [])

  return null
}
