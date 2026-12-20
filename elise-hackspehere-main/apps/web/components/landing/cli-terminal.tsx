'use client'

import { Check, Copy, Terminal } from 'lucide-react'
import { useId, useState } from 'react'
import styles from './explore.module.css'
import { ModuleCardMotion } from './module-card-motion'

export type CliCommand = { name: string; description: string }
export function CliTerminal({
  commands,
  labels,
}: {
  commands: CliCommand[]
  labels: { copy: string; copied: string; copyFailed: string; terminal: string; note: string }
}) {
  const [active, setActive] = useState(0)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const panel = useId()
  const command = `node packages/cli/dist/cli.js ${commands[active].name} --help`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command)
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }
  return (
    <ModuleCardMotion className={styles.terminalContainer}>
      <fieldset className={styles.commandPicker}>
        <legend className="sr-only">{labels.terminal}</legend>
        {commands.map((item, i) => (
          <button
            key={item.name}
            type="button"
            aria-controls={panel}
            aria-pressed={i === active}
            onClick={() => {
              setActive(i)
              setCopyState('idle')
            }}
          >
            {item.name}
          </button>
        ))}
      </fieldset>
      <div className={styles.terminal} data-module-visual="terminal" id={panel}>
        <div className={styles.windowBar}>
          <span>
            <Terminal size={14} /> @elise/cli
          </span>
          <span>~/elise</span>
        </div>
        <div className={styles.terminalBody}>
          <span className={styles.terminalComment}># {labels.terminal}</span>
          <div className={styles.commandLine} data-module-phase={0}>
            <span aria-hidden="true">$</span>
            <code>{command}</code>
            <span className={styles.typeReveal} key={command} aria-hidden="true" />
          </div>
          <p className={styles.commandDescription}>{commands[active].description}</p>
          <div className={styles.copyRow}>
            <button type="button" onClick={copy}>
              {copyState === 'copied' ? <Check size={14} /> : <Copy size={14} />}
              {copyState === 'copied' ? labels.copied : labels.copy}
            </button>
            <span role="status">{copyState === 'failed' ? labels.copyFailed : copyState === 'copied' ? labels.copied : ''}</span>
          </div>
        </div>
      </div>
      <p className={styles.smallNote}>{labels.note}</p>
    </ModuleCardMotion>
  )
}
