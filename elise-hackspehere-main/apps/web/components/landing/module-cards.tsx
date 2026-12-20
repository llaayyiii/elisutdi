import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUpRight,
  FileCheck2,
  Fingerprint,
  GraduationCap,
  LockKeyhole,
  Network,
  Search,
  Wallet,
} from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'
import type { T } from '@/lib/i18n'
import { ModuleCardMotion } from './module-card-motion'
import styles from './module-cards.module.css'

const IDS = ['seal', 'dual', 'merkle', 'id', 'proof', 'scan', 'chain', 'flow'] as const
type ModuleId = (typeof IDS)[number]

function Step({ icon, children, phase = 0 }: { icon: ReactNode; children: ReactNode; phase?: number }) {
  return (
    <div className={styles.step} data-module-phase={phase}>
      <span className={styles.stepHighlight} data-module-highlight />
      <span className={styles.stepIcon}>{icon}</span>
      <span>{children}</span>
    </div>
  )
}

function Preview({ id, t }: { id: ModuleId; t: T }) {
  const label = (
    key:
      | 'report'
      | 'commit'
      | 'reveal'
      | 'campus'
      | 'attester'
      | 'siakad'
      | 'feeder'
      | 'compare'
      | 'grades'
      | 'graduation'
      | 'merkleRoot'
      | 'issue'
      | 'select'
      | 'share'
      | 'undisclosed'
      | 'proofInput'
      | 'signature'
      | 'merkleProof'
      | 'publicRecord'
      | 'consortium'
      | 'anchorRecord'
      | 'publicNetwork'
      | 'ukt'
      | 'payment'
      | 'receipt'
      | 'scholarship'
      | 'eligibility'
      | 'disbursement',
  ) => t(`publik.landing.preview.${key}`)
  return (
    <div className={styles.visual} data-module-visual={id} aria-hidden="true">
      <div className={styles.pixels} />
      <div className={styles.window}>
        <div className={styles.toolbar}>
          <span className={styles.brand}>
            <span className={styles.brandMark} /> ELISE
          </span>
          <span className={styles.windowLabel}>{t(`publik.landing.preview.${id}`)}</span>
        </div>
        <div className={styles.screen}>
          {id === 'scan' && <span className={styles.scanner} data-module-scanner />}
          {id === 'seal' && (
            <div className={styles.verticalFlow}>
              <Step phase={0} icon={<FileCheck2 size={17} />}>
                {label('report')}
              </Step>
              <ArrowDown className={styles.connector} size={14} data-module-connector data-module-phase={1} />
              <Step phase={2} icon={<LockKeyhole size={17} />}>
                {label('commit')}
              </Step>
              <ArrowDown className={styles.connector} size={14} data-module-connector data-module-phase={3} />
              <Step phase={4} icon={<Search size={17} />}>
                {label('reveal')}
              </Step>
            </div>
          )}
          {id === 'dual' && (
            <>
              <div className={styles.compare}>
                {(['campus', 'attester'] as const).map((role, i) => (
                  <div className={styles.compareNode} key={role} data-module-phase={i}>
                    <span className={styles.stepHighlight} data-module-highlight />
                    <Fingerprint size={28} strokeWidth={1.25} />
                    <strong>{label(role)}</strong>
                    <span>{label(i === 0 ? 'siakad' : 'feeder')}</span>
                  </div>
                ))}
              </div>
              <div className={styles.caption} data-module-phase={3}>
                <ArrowLeftRight size={15} />
                {label('compare')}
              </div>
            </>
          )}
          {id === 'merkle' && (
            <>
              <div className={styles.sources}>
                <Step icon={<FileCheck2 size={16} />}>{label('grades')}</Step>
                <Step icon={<GraduationCap size={16} />}>{label('graduation')}</Step>
              </div>
              <svg data-module-phase={2} data-module-connector aria-hidden="true" className={styles.tree} viewBox="0 0 300 40" fill="none">
                <path d="M75 0v15h150V0M150 15v25" stroke="currentColor" />
              </svg>
              <Step phase={3} icon={<Fingerprint size={21} />}>
                {label('merkleRoot')}
              </Step>
              <div className={styles.caption} data-module-phase={4}>
                <LockKeyhole size={13} />
                {t('publik.landing.preview.campusData')}
              </div>
            </>
          )}
          {id === 'id' && (
            <div className={styles.verticalFlow}>
              <Step phase={0} icon={<GraduationCap size={18} />}>
                {label('graduation')}
              </Step>
              <ArrowDown className={styles.connector} size={14} data-module-connector data-module-phase={1} />
              <Step phase={2} icon={<Search size={17} />}>
                {label('compare')}
              </Step>
              <ArrowDown className={styles.connector} size={14} data-module-connector data-module-phase={3} />
              <Step phase={4} icon={<Wallet size={17} />}>
                {label('issue')}
              </Step>
            </div>
          )}
          {id === 'proof' && (
            <>
              <div className={styles.selectionTitle} data-module-phase={0}>
                <FileCheck2 size={17} />
                {label('grades')}
              </div>
              <div className={styles.selectionBranches}>
                <div>
                  <ArrowDown size={14} data-module-connector data-module-phase={1} />
                  <Step phase={2} icon={<Search size={16} />}>
                    {label('select')}
                  </Step>
                  <ArrowDown size={14} data-module-connector data-module-phase={3} />
                  <span className={styles.chip} data-module-phase={4}>
                    {label('share')}
                  </span>
                </div>
                <div>
                  <ArrowDown size={14} data-module-connector data-module-phase={1} />
                  <Step phase={2} icon={<LockKeyhole size={16} />}>
                    {label('undisclosed')}
                  </Step>
                  <ArrowDown size={14} data-module-connector data-module-phase={3} />
                  <span className={styles.chip} data-module-phase={4}>
                    {t('publik.landing.preview.countOnly')}
                  </span>
                </div>
              </div>
            </>
          )}
          {id === 'scan' && (
            <>
              <div className={styles.selectionTitle} data-module-phase={0}>
                <Search size={17} />
                {label('proofInput')}
              </div>
              <div className={styles.inspections}>
                <Step phase={1} icon={<FileCheck2 size={16} />}>
                  {label('signature')}
                </Step>
                <Step phase={2} icon={<Fingerprint size={16} />}>
                  {label('merkleProof')}
                </Step>
                <Step phase={3} icon={<Network size={16} />}>
                  {label('publicRecord')}
                </Step>
              </div>
            </>
          )}
          {id === 'chain' && (
            <div className={styles.verticalFlow}>
              <Step phase={0} icon={<Network size={18} />}>
                {label('consortium')}
              </Step>
              <ArrowDown className={styles.connector} size={14} data-module-connector data-module-phase={1} />
              <Step phase={2} icon={<Fingerprint size={18} />}>
                {label('anchorRecord')}
              </Step>
              <ArrowDown className={styles.connector} size={14} data-module-connector data-module-phase={3} />
              <Step phase={4} icon={<Network size={18} />}>
                {label('publicNetwork')}
              </Step>
            </div>
          )}
          {id === 'flow' && (
            <div className={styles.fundingFlows}>
              <div>
                <span className={styles.flowTitle}>{label('ukt')}</span>
                <Step phase={0} icon={<Wallet size={16} />}>
                  {label('payment')}
                </Step>
                <ArrowDown size={14} />
                <Step phase={2} icon={<FileCheck2 size={16} />}>
                  {label('receipt')}
                </Step>
              </div>
              <div>
                <span className={styles.flowTitle}>{label('scholarship')}</span>
                <Step phase={1} icon={<Search size={16} />}>
                  {label('eligibility')}
                </Step>
                <ArrowDown size={14} />
                <Step phase={3} icon={<Wallet size={16} />}>
                  {label('disbursement')}
                </Step>
              </div>
            </div>
          )}
        </div>
      </div>
      <span className={styles.diagramLabel}>{t('publik.landing.preview.diagram')}</span>
    </div>
  )
}

export function ModuleCards({ t, verifierUrl }: { t: T; verifierUrl: string }) {
  const destinations: Partial<Record<ModuleId, string>> = {
    seal: '/masuk',
    dual: '/masuk',
    id: '/masuk',
    proof: '/masuk',
    scan: verifierUrl,
    flow: '/masuk',
  }
  return (
    <ModuleCardMotion className={styles.grid}>
      {IDS.map((id, i) => {
        const href = destinations[id]
        const content = (
          <>
            <Preview id={id} t={t} />
            <div className={styles.copy}>
              <div className={styles.cardMeta}>
                <span>{String(i + 1).padStart(2, '0')}</span>
                <span>{t(`publik.landing.module.${id}.tag`)}</span>
              </div>
              <h3>{t(`publik.landing.module.${id}.title`)}</h3>
              <p>{t(`publik.landing.module.${id}.body`)}</p>
              {href && (
                <span className={styles.action}>
                  <span>{t(href === '/masuk' ? 'publik.landing.modules.signInRequired' : 'publik.landing.modules.openVerifier')}</span>
                  <ArrowUpRight size={17} aria-hidden="true" />
                </span>
              )}
            </div>
          </>
        )
        return (
          <article className={styles.card} key={id}>
            {href ? (
              href.startsWith('/') ? (
                <Link className={styles.cardLink} href={href}>
                  {content}
                </Link>
              ) : (
                <a className={styles.cardLink} href={href}>
                  {content}
                </a>
              )
            ) : (
              content
            )}
          </article>
        )
      })}
    </ModuleCardMotion>
  )
}
