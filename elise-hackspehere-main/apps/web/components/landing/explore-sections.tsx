import {
  ArrowDown,
  ArrowUpRight,
  Bot,
  Braces,
  FileSearch,
  Fingerprint,
  GraduationCap,
  Layers,
  Network,
  ScanText,
  Search,
  Shield,
  Terminal,
} from 'lucide-react'
import Image from 'next/image'
import type { ReactNode } from 'react'
import type { T } from '@/lib/i18n'
import { CliTerminal } from './cli-terminal'
import styles from './explore.module.css'
import { ModuleCardMotion } from './module-card-motion'
import { ProductTour } from './product-tour'

const REPO = 'https://github.com/0x1e30c3/elise-hackspehere'
const TOUR = [
  { id: 'report', path: '/kampus/pelaporan' },
  { id: 'review', path: '/pemerintah/antrean' },
  { id: 'issue', path: '/kampus/ijazah' },
  { id: 'share', path: '/mahasiswa/ijazah' },
  { id: 'verify', path: '/ijazah/' },
] as const
const AI = [
  { id: 'campus', icon: <FileSearch size={22} /> },
  { id: 'student', icon: <GraduationCap size={22} /> },
  { id: 'government', icon: <Search size={22} /> },
] as const
const METHODS = [
  { id: 'qbft', file: 'consensus' },
  { id: 'dual', file: 'contracts' },
  { id: 'merkle', file: 'hashing' },
  { id: 'credentials', file: 'credentials' },
  { id: 'anchoring', file: 'anchoring' },
  { id: 'stateproof', file: 'stateproof' },
] as const

function Heading({ eyebrow, title, lead }: { eyebrow: string; title: string; lead: string }) {
  return (
    <div className={styles.heading}>
      <span className={styles.eyebrow}>{eyebrow}</span>
      <h2 data-split>{title}</h2>
      <p data-fade>{lead}</p>
    </div>
  )
}
function Signal({ children, icon, phase }: { children: ReactNode; icon: ReactNode; phase: number }) {
  return (
    <div className={styles.signal} data-module-phase={phase}>
      <span className={styles.signalHighlight} data-module-highlight />
      <span>{icon}</span>
      <span>{children}</span>
    </div>
  )
}

export function ExploreSections({ t, verifierUrl }: { t: T; verifierUrl: string }) {
  return (
    <>
      <section id="alur-penggunaan" data-tone="dark" className={`${styles.section} ${styles.tourSection}`}>
        <nav className={styles.sectionNav} aria-label={t('publik.landing.footer.thisPage')}>
          {(['flow', 'ai', 'cli', 'research'] as const).map((key, i) => (
            <a key={key} href={['#alur-penggunaan', '#fitur-ai', '#npm-cli', '#research'][i]}>
              {t(`publik.explore.nav.${key}`)}
              <ArrowDown size={12} />
            </a>
          ))}
        </nav>
        <Heading eyebrow={t('publik.explore.flow.eyebrow')} title={t('publik.explore.flow.title')} lead={t('publik.explore.flow.lead')} />
        <ProductTour
          steps={TOUR.map(step => ({
            ...step,
            image: `/landing/${step.id === 'share' ? 'share-proof' : step.id === 'verify' ? 'verify-result' : step.id}.png`,
            role: t(`publik.explore.flow.${step.id}.role`),
            title: t(`publik.explore.flow.${step.id}.title`),
            body: t(`publik.explore.flow.${step.id}.body`),
          }))}
          verifierUrl={verifierUrl}
          labels={{
            controls: t('publik.explore.flow.controls'),
            demo: t('publik.explore.flow.demo'),
            imageNote: t('publik.explore.flow.imageNote'),
            next: t('publik.explore.flow.next'),
            previous: t('publik.explore.flow.previous'),
            open: t('publik.explore.flow.open'),
            verify: t('publik.explore.flow.verify'),
          }}
        />
      </section>

      <section id="fitur-ai" data-tone="dark" className={styles.section}>
        <Heading eyebrow={t('publik.explore.ai.eyebrow')} title={t('publik.explore.ai.title')} lead={t('publik.explore.ai.lead')} />
        <ModuleCardMotion className={styles.aiGrid}>
          {AI.map(item => (
            <article key={item.id} className={styles.aiCard}>
              <div className={styles.aiVisual} data-module-visual={`ai-${item.id}`} aria-hidden="true">
                <div className={styles.aiPixels} />
                <div className={styles.miniWindow}>
                  <div className={styles.windowBar}>
                    <span>{item.icon} ELISE</span>
                    <Bot size={15} />
                  </div>
                  <div className={styles.aiSteps}>
                    <Signal phase={0} icon={<ScanText size={15} />}>
                      {t(`publik.explore.ai.${item.id}.input`)}
                    </Signal>
                    <ArrowDown size={14} data-module-phase={1} data-module-connector />
                    <Signal phase={2} icon={<Braces size={15} />}>
                      {t(`publik.explore.ai.${item.id}.process`)}
                    </Signal>
                    <ArrowDown size={14} data-module-phase={3} data-module-connector />
                    <Signal phase={4} icon={<FileSearch size={15} />}>
                      {t(`publik.explore.ai.${item.id}.output`)}
                    </Signal>
                  </div>
                </div>
              </div>
              <div className={styles.aiCopy}>
                <span className={styles.eyebrow}>{t(`publik.explore.ai.${item.id}.role`)}</span>
                <h3>{t(`publik.explore.ai.${item.id}.title`)}</h3>
                <p>{t(`publik.explore.ai.${item.id}.body`)}</p>
              </div>
            </article>
          ))}
        </ModuleCardMotion>
        <div className={styles.moreAi}>
          {(['verification', 'governance', 'remediation'] as const).map(id => (
            <div key={id}>
              <span className={styles.smallDiamond} aria-hidden="true" />
              <h3>{t(`publik.explore.ai.more.${id}.title`)}</h3>
              <p>{t(`publik.explore.ai.more.${id}.body`)}</p>
            </div>
          ))}
        </div>
        <div className={styles.sectionFoot}>
          <p>
            <Shield size={17} aria-hidden="true" />
            {t('publik.explore.ai.note')}
          </p>
          <a href="/masuk">
            {t('publik.explore.ai.open')}
            <ArrowUpRight size={16} />
          </a>
        </div>
      </section>

      <section id="npm-cli" data-tone="dark" className={`${styles.section} ${styles.cliSection}`}>
        <div className={styles.cliGrid}>
          <div className={styles.cliIntro}>
            <Heading eyebrow={t('publik.explore.cli.eyebrow')} title={t('publik.explore.cli.title')} lead={t('publik.explore.cli.lead')} />
            <div className={styles.packageName}>
              <Terminal size={20} />
              <code>@elise/cli</code>
              <span>v0.1.0</span>
            </div>
            <p className={styles.smallNote}>{t('publik.explore.cli.requirements')}</p>
            <a className={styles.textLink} href={REPO} target="_blank" rel="noreferrer">
              {t('publik.explore.cli.source')}
              <ArrowUpRight size={16} />
            </a>
          </div>
          <div className={styles.cliWorkspace}>
            <div className={styles.setup}>
              <span className={styles.eyebrow}>{t('publik.explore.cli.availability')}</span>
              <pre>
                <code>pnpm --filter @elise/cli build{'\n'}node packages/cli/dist/cli.js --help</code>
              </pre>
            </div>
            <CliTerminal
              commands={(['hash', 'proof', 'verify', 'did', 'anchor', 'node'] as const).map(name => ({
                name,
                description: t(`publik.explore.cli.${name}`),
              }))}
              labels={{
                copy: t('publik.explore.cli.copy'),
                copied: t('publik.explore.cli.copied'),
                copyFailed: t('publik.explore.cli.copyFailed'),
                terminal: t('publik.explore.cli.terminal'),
                note: t('publik.explore.cli.commandNote'),
              }}
            />
          </div>
        </div>
        <div className={styles.cliNotes}>
          <p>{t('publik.explore.cli.availabilityBody')}</p>
          <p>{t('publik.explore.cli.scope')}</p>
          <a href="/landing/docs/cli.md" download>
            {t('publik.explore.cli.docs')}
            <ArrowDown size={14} />
          </a>
        </div>
      </section>

      <section id="research" data-tone="dark" className={`${styles.section} ${styles.researchSection}`}>
        <Heading
          eyebrow={t('publik.explore.research.eyebrow')}
          title={t('publik.explore.research.title')}
          lead={t('publik.explore.research.lead')}
        />
        <div className={styles.researchStats}>
          {(
            [
              ['4', 'validators'],
              ['3 / 4', 'quorum'],
              ['2 s', 'period'],
              ['11', 'contracts'],
            ] as const
          ).map(([value, key]) => (
            <div key={key}>
              <strong>{value}</strong>
              <span>{t(`publik.explore.research.stat.${key}`)}</span>
            </div>
          ))}
        </div>
        <p className={styles.statNote}>{t('publik.explore.research.statNote')}</p>
        <figure className={styles.architecture}>
          <div className={styles.architectureBar}>
            <span>{t('publik.explore.research.diagram')}</span>
            <span className={styles.testnet}>{t('publik.explore.research.testnet')}</span>
          </div>
          <a href="/landing/architecture.jpeg" target="_blank" rel="noreferrer" aria-label={t('publik.explore.research.fullDiagram')}>
            <Image
              src="/landing/architecture.jpeg"
              width={1600}
              height={983}
              sizes="(max-width: 1280px) 100vw, 1280px"
              className={styles.architectureImage}
              alt={t('publik.explore.research.imageAlt')}
            />
          </a>
          <figcaption className={styles.diagramFoot}>
            <p>{t('publik.explore.research.diagramNote')}</p>
            <a className={styles.diagramLink} href="/landing/architecture.jpeg" target="_blank" rel="noreferrer">
              {t('publik.explore.research.fullDiagram')}
              <ArrowUpRight size={15} />
            </a>
          </figcaption>
        </figure>
        <div className={styles.pillars}>
          {(
            [
              { id: 'institutions', icon: <Network size={23} /> },
              { id: 'privacy', icon: <Shield size={23} /> },
              { id: 'dual', icon: <Fingerprint size={23} /> },
              { id: 'anchor', icon: <Layers size={23} /> },
            ] as const
          ).map(item => (
            <article key={item.id} className={styles.pillar}>
              {item.icon}
              <h3>{t(`publik.explore.research.pillar.${item.id}.title`)}</h3>
              <p>{t(`publik.explore.research.pillar.${item.id}.body`)}</p>
            </article>
          ))}
        </div>
        <h3 className={styles.researchSubheading}>{t('publik.explore.research.stepsTitle')}</h3>
        <ol className={styles.researchSteps}>
          {(['seal', 'attest', 'reveal', 'issue', 'verify'] as const).map((key, i) => (
            <li key={key}>
              <span>{String(i + 1).padStart(2, '0')}</span>
              <p>{t(`publik.explore.research.step.${key}`)}</p>
            </li>
          ))}
        </ol>
        <div className={styles.methodList}>
          {METHODS.map((method, i) => (
            <details key={method.id} className={styles.method}>
              <summary>
                <span className={styles.methodNumber}>{String(i + 1).padStart(2, '0')}</span>
                <h3>{t(`publik.explore.research.${method.id}.title`)}</h3>
                <span className={styles.methodTag}>{t(`publik.explore.research.${method.id}.tag`)}</span>
                <span className={styles.methodToggle} aria-hidden="true">
                  +
                </span>
              </summary>
              <div className={styles.methodBody}>
                <p>{t(`publik.explore.research.${method.id}.body`)}</p>
                <p className={styles.methodLimit}>{t(`publik.explore.research.${method.id}.limit`)}</p>
                <a href={`/landing/docs/${method.file}.md`} download>
                  {t('publik.explore.research.notes')}
                  <ArrowDown size={14} />
                </a>
              </div>
            </details>
          ))}
        </div>
        <p className={styles.researchNote}>{t('publik.explore.research.limit')}</p>
        <div className={styles.faq}>
          <h3>{t('publik.explore.research.faqTitle')}</h3>
          {(['token', 'history', 'trust', 'privacy', 'keys'] as const).map(key => (
            <details key={key} className={styles.method}>
              <summary>
                {t(`publik.explore.research.faq.${key}.q`)}
                <span className={styles.methodToggle} aria-hidden="true">
                  +
                </span>
              </summary>
              <p>{t(`publik.explore.research.faq.${key}.a`)}</p>
            </details>
          ))}
        </div>
        <div className={styles.glossary}>
          <h3>{t('publik.explore.research.glossaryTitle')}</h3>
          <dl>
            {(
              [
                ['qbft', 'QBFT'],
                ['salt', 'Salt'],
                ['merkle', 'Merkle root'],
                ['anchor', 'Anchor'],
                ['stateproof', 'State proof'],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{t(`publik.explore.research.glossary.${key}`)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    </>
  )
}
