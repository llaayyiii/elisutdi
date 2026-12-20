'use client'

import gsap from 'gsap'
import { type ReactNode, useEffect, useRef } from 'react'
import { motionReduced } from './fx'

/** Keeps animation local to the diagrams; labels always describe features, never live results. */
export function ModuleCardMotion({ children, className }: { children: ReactNode; className: string }) {
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = root.current
    if (!container) return
    const preference = matchMedia('(prefers-reduced-motion: reduce)')
    let dispose = () => {}

    const configure = () => {
      dispose()
      dispose = () => {}
      if (motionReduced()) return

      const timelines = new Map<HTMLElement, gsap.core.Timeline>()
      const visible = new Set<Element>()
      const sync = () => {
        for (const [visual, timeline] of timelines) {
          const running = visible.has(visual) && !document.hidden
          visual.dataset.motionRunning = String(running)
          if (running) timeline.play()
          else timeline.pause()
        }
      }
      const context = gsap.context(() => {
        for (const visual of container.querySelectorAll<HTMLElement>('[data-module-visual]')) {
          const timeline = gsap.timeline({ paused: true, repeat: -1, repeatDelay: 1.4 })
          const stages = visual.querySelectorAll<HTMLElement>('[data-module-phase]')
          for (const stage of stages) {
            const at = Number(stage.dataset.modulePhase) * 0.85
            const connector = stage.hasAttribute('data-module-connector')
            timeline.fromTo(
              stage,
              { opacity: connector ? 0.25 : 0.55, y: connector ? -4 : 5 },
              { opacity: 1, y: 0, duration: 0.55, ease: 'power2.out', immediateRender: false },
              at,
            )
            const highlight = stage.querySelector('[data-module-highlight]')
            if (highlight) {
              timeline.fromTo(highlight, { opacity: 0 }, { opacity: 1, duration: 0.4, immediateRender: false }, at + 0.1)
              timeline.to(highlight, { opacity: 0, duration: 0.8 }, at + 1.1)
            }
            if (connector) timeline.to(stage, { opacity: 0.4, duration: 0.6 }, at + 0.7)
          }
          const scanner = visual.querySelector('[data-module-scanner]')
          if (scanner)
            timeline
              .fromTo(scanner, { y: 0, opacity: 0 }, { y: 160, opacity: 0.65, duration: 3.2, ease: 'none', immediateRender: false }, 0.3)
              .to(scanner, { opacity: 0, duration: 0.3 }, 3.5)
          // Hold the complete diagram before the next pass; no status or data is generated.
          timeline.to(stages, { opacity: 1, y: 0, duration: 0.6 }, 5.8)
          timelines.set(visual, timeline)
        }
      }, container)

      const observer = new IntersectionObserver(
        entries => {
          for (const entry of entries) {
            if (entry.isIntersecting && entry.intersectionRatio >= 0.2) visible.add(entry.target)
            else visible.delete(entry.target)
          }
          sync()
        },
        { threshold: 0.2 },
      )
      for (const visual of timelines.keys()) observer.observe(visual)
      document.addEventListener('visibilitychange', sync)
      dispose = () => {
        observer.disconnect()
        document.removeEventListener('visibilitychange', sync)
        context.revert()
        for (const visual of timelines.keys()) delete visual.dataset.motionRunning
      }
    }

    configure()
    preference.addEventListener('change', configure)
    const settings = new MutationObserver(configure)
    settings.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
    return () => {
      dispose()
      preference.removeEventListener('change', configure)
      settings.disconnect()
    }
  }, [])

  return (
    <div ref={root} data-stagger className={className}>
      {children}
    </div>
  )
}
