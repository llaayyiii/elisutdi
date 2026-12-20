'use client'

import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react'
import Image from 'next/image'
import { useId, useState } from 'react'
import styles from './explore.module.css'

export type TourStep = { id: string; role: string; title: string; body: string; path: string; image: string }

export function ProductTour({
  steps,
  labels,
  verifierUrl,
}: {
  steps: TourStep[]
  labels: { controls: string; demo: string; imageNote: string; next: string; previous: string; open: string; verify: string }
  verifierUrl: string
}) {
  const [active, setActive] = useState(0)
  const panel = useId()
  const note = useId()
  const step = steps[active]
  return (
    <div className={styles.tour}>
      <ol className={styles.tourSteps} aria-label={labels.controls}>
        {steps.map((item, i) => (
          <li key={item.id}>
            <button
              type="button"
              aria-pressed={active === i}
              aria-controls={panel}
              onClick={() => setActive(i)}
              className={styles.tourButton}
            >
              <span className={styles.stepNumber}>{String(i + 1).padStart(2, '0')}</span>
              <span>
                <small>{item.role}</small>
                <strong>{item.title}</strong>
              </span>
              <ArrowUpRight size={16} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      <div className={styles.tourPanel} id={panel}>
        <figure className={styles.productWindow}>
          <div className={styles.windowBar}>
            <span className={styles.windowDots} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>{step.path}</span>
            <span className={styles.eliseWord}>ELISE</span>
          </div>
          <div key={step.id} className={styles.screenshot}>
            <Image
              src={step.image}
              alt={`${step.role} — ${step.title}`}
              width={1440}
              height={1000}
              sizes="(max-width: 800px) 100vw, 70vw"
              aria-describedby={note}
            />
          </div>
          <figcaption className={styles.demoCaption}>{labels.demo}</figcaption>
        </figure>
        <div className={styles.tourDescription}>
          <div aria-live="polite" aria-atomic="true">
            <span className={styles.eyebrow}>{step.role}</span>
            <h3>{step.title}</h3>
            <p>{step.body}</p>
          </div>
          <div className={styles.tourArrows}>
            <button type="button" onClick={() => setActive(active - 1)} disabled={active === 0} aria-label={labels.previous}>
              <ArrowLeft size={18} />
            </button>
            <span>
              {active + 1} / {steps.length}
            </span>
            <button type="button" onClick={() => setActive(active + 1)} disabled={active === steps.length - 1} aria-label={labels.next}>
              <ArrowRight size={18} />
            </button>
          </div>
        </div>
        <div className={styles.tourFoot}>
          <p id={note}>{labels.imageNote}</p>
          <a href={active === steps.length - 1 ? verifierUrl : '/masuk'}>
            {active === steps.length - 1 ? labels.verify : labels.open}
            <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        </div>
      </div>
    </div>
  )
}
