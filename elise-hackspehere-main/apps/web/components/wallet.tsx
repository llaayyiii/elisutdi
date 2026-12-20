'use client'
// The student's wallet behind one interface, whichever implementation holds the key: a Privy embedded wallet (when
// the portal has a Privy App ID) or the demo wallet in this browser. Pages render <StudentWallet> (server) around
// their content; forms ask useSignerFor(address) for a signer and sign the definitions from lib/signing.ts.
// Each context (diploma, KTM, scholarships, objections, refunds, DID) has its own address, derived here from the
// wallet (contextPrivateKey); a signer for one of those addresses signs with that context's key, in this browser.
import { type WalletContext as AddressContext, contextPrivateKey, WALLET_CONTEXTS } from '@elise/hashing/contexts'
import { CheckCircle2Icon, KeyRoundIcon, LogOutIcon, MailIcon, Trash2Icon, WalletIcon } from 'lucide-react'
import dynamic from 'next/dynamic'
import { Component, createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState, useTransition } from 'react'
import { type Hex, isAddressEqual, type TypedDataDefinition } from 'viem'
import { type PrivateKeyAccount, privateKeyToAccount } from 'viem/accounts'
import { FormMessage } from '@/components/action-form'
import { Address } from '@/components/address'
import { Banner, Card, TechDetails } from '@/components/elise'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { type ActionState, failed } from '@/lib/action-state'
import { useT } from '@/lib/i18n/client'
import type { StudentTypedData } from '@/lib/signing'
import { contextWalletMessage, type WalletKind, walletChoiceKey, walletKind, walletMessage } from '@/lib/wallet'
import { useDemoWallet } from './demo-wallet'

export type Wallet = {
  kind: WalletKind
  ready: boolean
  /** the wallet's address once there is one */
  address: Hex | null
  /** the address registered on the student's account (where funds and refunds are sent) */
  registered: string | null
  /** why this wallet can't be used here (Privy unreachable, origin not allowed, creation failed) */
  error: string | null
  /** the error came from one attempt (login or wallet creation), so trying again may work */
  retryable: boolean
  /** Privy: the email signed in to the wallet */
  label: string | null
  /** Privy: signed in with email; demo: a key exists in this browser */
  signedIn: boolean
  /** Privy: email login, then the embedded wallet is created; demo: a new key in this browser */
  connect: () => Promise<void>
  /** EIP-191 personal_sign (wallet registration) */
  signMessage: (message: string) => Promise<Hex>
  /** EIP-712, one of the definitions in lib/signing.ts */
  signTypedData: (data: StudentTypedData) => Promise<Hex>
  /** seed of the per-context keys: the demo key itself, or keccak256 of a signature (Privy, asked once per page) */
  seed: () => Promise<Hex>
  /** Privy: sign out of the wallet; demo: delete the key from this browser */
  disconnect: () => Promise<void>
  /** demo mode: the anvil account index behind this student's demo wallet */
  devIndex: number | null
  importDev: (() => void) | null
}

type ContextMap = Partial<Record<AddressContext, string>>

type Ctx = {
  wallet: Wallet
  /** demo mode with Privy configured: the student may switch between the two */
  choose: ((kind: WalletKind) => void) | null
  /** the per-context addresses registered on the account */
  contexts: ContextMap
  /** the per-context addresses of the wallet in this browser, once known (demo: at once; Privy: after one signature) */
  derived: Record<AddressContext, Hex> | null
  /** the key of one context, derived from the wallet (asks the Privy wallet for its seed signature the first time) */
  contextAccount: (context: AddressContext) => Promise<PrivateKeyAccount>
}

const WalletContext = createContext<Ctx | null>(null)

const PrivyWallet = dynamic(() => import('./privy-wallet'), { ssr: false })

/** Thrown only when something signs before the wallet loaded; the buttons are disabled until then. */
const NOT_READY = 'Wallet not ready yet.'

const PRIVY_LOADING: Wallet = {
  kind: 'privy',
  ready: false,
  address: null,
  registered: null,
  error: null,
  retryable: false,
  label: null,
  signedIn: false,
  connect: async () => {},
  signMessage: async () => {
    throw new Error(NOT_READY)
  },
  signTypedData: async () => {
    throw new Error(NOT_READY)
  },
  seed: async () => {
    throw new Error(NOT_READY)
  },
  disconnect: async () => {},
  devIndex: null,
  importDev: null,
}

const deriveAll = (seed: Hex, programId: Hex) =>
  Object.fromEntries(WALLET_CONTEXTS.map(c => [c, privateKeyToAccount(contextPrivateKey(seed, c, programId))])) as Record<
    AddressContext,
    PrivateKeyAccount
  >

/** Catches the Privy SDK failing to load or render, so the page around it keeps working. */
class PrivyBoundary extends Component<
  { onError: (message: string) => void; failedText: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onError(this.props.failedText)
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const readChoice = (login: string): WalletKind | null => {
  try {
    const v = window.localStorage.getItem(walletChoiceKey(login))
    return v === 'demo' || v === 'privy' ? v : null
  } catch {
    return null
  }
}

export function WalletProvider({
  login,
  registered,
  contexts,
  programId,
  devIndex,
  privyAppId,
  demo,
  children,
}: {
  login: string
  registered: string | null
  /** the per-context addresses registered on the account */
  contexts: ContextMap
  /** the student's program, part of every context key */
  programId: Hex
  devIndex: number | null
  /** public Privy App ID from the portal config; null = demo wallet only */
  privyAppId: string | null
  /** ELISE_DEMO=1: the demo wallet stays available next to Privy */
  demo: boolean
  children: ReactNode
}) {
  const t = useT()
  const [choice, setChoice] = useState<WalletKind | null>(null)
  useEffect(() => setChoice(readChoice(login)), [login])
  const kind = walletKind({ privyAppId, demo, choice })
  const demoWallet = useDemoWallet({ login, registered, devIndex })
  const [privy, setPrivy] = useState<Wallet>(PRIVY_LOADING)
  const [privyCrash, setPrivyCrash] = useState<string | null>(null)
  const onPrivy = useCallback((w: Wallet) => setPrivy(w), [])
  // context keys of the wallet in this browser, per wallet address; the demo key derives them at once
  const [accounts, setAccounts] = useState<{ address: Hex; keys: Record<AddressContext, PrivateKeyAccount> } | null>(null)
  const active = kind === 'demo' ? demoWallet : privy
  useEffect(() => {
    if (kind !== 'demo' || !demoWallet.address) return
    let live = true
    void demoWallet.seed().then(seed => {
      if (live && demoWallet.address) setAccounts({ address: demoWallet.address, keys: deriveAll(seed, programId) })
    })
    return () => {
      live = false
    }
  }, [kind, demoWallet, programId])

  const value = useMemo<Ctx>(() => {
    const wallet =
      kind === 'demo' ? demoWallet : privyCrash ? { ...privy, ready: true, error: privyCrash, retryable: false } : { ...privy, registered }
    const choose =
      privyAppId && demo
        ? (k: WalletKind) => {
            try {
              window.localStorage.setItem(walletChoiceKey(login), k)
            } catch {}
            setChoice(k)
          }
        : null
    const mine = accounts && active.address && same(accounts.address, active.address) ? accounts.keys : null
    const contextAccount = async (context: AddressContext) => {
      if (mine) return mine[context]
      const address = active.address
      if (!address) throw new Error(kind === 'privy' ? t('common.wallet.needPrivy') : t('common.wallet.needDemo'))
      const keys = deriveAll(await active.seed(), programId)
      setAccounts({ address, keys })
      return keys[context]
    }
    const derived = mine ? (Object.fromEntries(WALLET_CONTEXTS.map(c => [c, mine[c].address])) as Record<AddressContext, Hex>) : null
    return { wallet, choose, contexts, derived, contextAccount }
  }, [kind, demoWallet, privy, privyCrash, registered, privyAppId, demo, login, accounts, active, contexts, programId, t])

  return (
    <WalletContext.Provider value={value}>
      {kind === 'privy' && privyAppId && (
        <PrivyBoundary onError={setPrivyCrash} failedText={t('common.wallet.privy.failed')}>
          <PrivyWallet appId={privyAppId} registered={registered} onChange={onPrivy} />
        </PrivyBoundary>
      )}
      {children}
    </WalletContext.Provider>
  )
}

function useWalletContext(): Ctx {
  const c = useContext(WalletContext)
  if (!c) throw new Error('useWallet outside WalletProvider')
  return c
}

export const useWallet = (): Wallet => useWalletContext().wallet

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && isAddressEqual(a as Hex, b as Hex)

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The wallet, whether it is the one registered on the account, and registering it. */
export function WalletCard({
  login,
  register,
  purpose,
  registeredNote,
}: {
  login: string
  register: (input: {
    address: string
    signature: string
    issuedAt: number
    contexts: { context: AddressContext; address: string; signature: string }[]
  }) => Promise<ActionState>
  /** what this page signs with the wallet, e.g. "Signs your grade objections." */
  purpose: string
  /** what being registered means on this page */
  registeredNote: string
}) {
  const { wallet: w, choose, contexts, derived, contextAccount } = useWalletContext()
  const t = useT()
  const [state, setState] = useState<ActionState>(null)
  const [pending, start] = useTransition()
  const address = w.address
  const masterRegistered = same(address, w.registered)
  // registered before per-context addresses existed, or with addresses this wallet doesn't derive
  const contextsMissing =
    masterRegistered &&
    (WALLET_CONTEXTS.some(c => !contexts[c]) || (!!derived && WALLET_CONTEXTS.some(c => !same(contexts[c], derived[c]))))
  const isRegistered = masterRegistered && !contextsMissing
  const privy = w.kind === 'privy'

  const run = (task: () => Promise<ActionState | undefined>) =>
    start(async () => {
      setState(null)
      try {
        const res = await task()
        if (res !== undefined) setState(res)
      } catch (e) {
        setState(failed(errorText(e)))
      }
    })
  const doRegister = () =>
    run(async () => {
      if (!address) return
      const issuedAt = Math.floor(Date.now() / 1000)
      const signature = await w.signMessage(walletMessage(login, address, issuedAt))
      // each context's own key proves its address (derived here; no key leaves the browser)
      const signed = await Promise.all(
        WALLET_CONTEXTS.map(async context => {
          const account = await contextAccount(context)
          const message = contextWalletMessage(login, context, account.address, issuedAt)
          return { context, address: account.address, signature: await account.signMessage({ message }) }
        }),
      )
      return register({ address, signature, issuedAt, contexts: signed })
    })

  const devButton = w.importDev && !isRegistered && (
    <Button size="sm" variant="outline" onClick={w.importDev} data-wallet="import-dev">
      {t('common.wallet.useDevKey', { index: w.devIndex ?? 0 })}
    </Button>
  )
  const switcher =
    choose &&
    (privy ? (
      <Button size="sm" variant="ghost" onClick={() => choose('demo')} data-wallet="use-demo">
        {t('common.wallet.useDemo')}
      </Button>
    ) : (
      <Button size="sm" variant="ghost" onClick={() => choose('privy')} data-wallet="use-privy">
        <MailIcon /> {t('common.wallet.usePrivy')}
      </Button>
    ))

  return (
    <Card
      title={t('common.wallet.title')}
      description={purpose}
      contentClassName="grid gap-3"
      data-section="dompet"
      data-wallet-kind={w.kind}
    >
      {!privy && (
        <Badge tone="warn" className="whitespace-normal">
          {t('common.wallet.demoBadge')}
        </Badge>
      )}
      {w.error ? (
        <>
          <Banner tone="bad" data-wallet-error="">
            {w.error}
          </Banner>
          {choose && privy && <p className="text-sm text-muted-foreground">{t('common.wallet.demoFallback')}</p>}
          <div className="flex flex-wrap gap-2">
            {w.retryable && (
              <Button size="sm" onClick={() => run(async () => void (await w.connect()))} disabled={pending} data-wallet="retry">
                {t('common.action.retry')}
              </Button>
            )}
            {switcher}
          </div>
        </>
      ) : !w.ready ? (
        <p className="text-sm text-muted-foreground">{t('common.wallet.opening')}</p>
      ) : !address ? (
        <>
          <p className="text-sm text-muted-foreground">
            {privy
              ? w.signedIn
                ? t('common.wallet.signedInNoWallet', { who: w.label ?? t('common.wallet.yourEmail') })
                : t('common.wallet.privyIntro')
              : t('common.wallet.demoIntro')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => run(async () => void (await w.connect()))} disabled={pending} data-wallet="create">
              {privy ? <MailIcon /> : <KeyRoundIcon />}
              {privy ? (w.signedIn ? t('common.wallet.create') : t('common.wallet.connect')) : t('common.wallet.createDemo')}
            </Button>
            {w.importDev && (
              <Button size="sm" variant="outline" onClick={w.importDev} data-wallet="import-dev">
                {t('common.wallet.useDevKey', { index: w.devIndex ?? 0 })}
              </Button>
            )}
            {privy && w.signedIn && (
              <Button size="sm" variant="ghost" onClick={() => run(async () => void (await w.disconnect()))}>
                <LogOutIcon /> {t('common.wallet.signOut')}
              </Button>
            )}
            {switcher}
          </div>
          <FormMessage state={state} />
        </>
      ) : (
        <>
          <div className="flex items-start gap-3 rounded-lg border p-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground">
              <WalletIcon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted-foreground">
                {privy
                  ? w.label
                    ? t('common.wallet.yoursWithLabel', { label: w.label })
                    : t('common.wallet.yours')
                  : t('common.wallet.browserAddress')}
              </p>
              <Address value={address} head={10} tail={8} data-wallet-address={address} />
            </div>
          </div>
          {isRegistered ? (
            <Banner tone="ok" icon={<CheckCircle2Icon />} data-wallet-state="registered">
              {t('common.wallet.registered')} {registeredNote}
            </Banner>
          ) : (
            <Banner tone="warn" data-wallet-state="unregistered">
              {contextsMissing ? (
                t('common.wallet.reregisterContexts')
              ) : w.registered ? (
                <span>
                  {t('common.wallet.otherRegistered.before')} (<Address value={w.registered} />
                  ). {t('common.wallet.otherRegistered.after')}
                </span>
              ) : (
                t('common.wallet.unregistered')
              )}
            </Banner>
          )}
          <div className="flex flex-wrap gap-2">
            {!isRegistered && (
              <Button size="sm" onClick={doRegister} disabled={pending} data-wallet="register">
                {pending ? t('common.wallet.signing') : w.registered ? t('common.wallet.reregister') : t('common.wallet.register')}
              </Button>
            )}
            {devButton}
            {privy ? (
              <Button size="sm" variant="ghost" onClick={() => run(async () => void (await w.disconnect()))}>
                <LogOutIcon /> {t('common.wallet.signOut')}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (window.confirm(t('common.wallet.removeConfirm'))) void w.disconnect()
                }}
              >
                <Trash2Icon /> {t('common.wallet.remove')}
              </Button>
            )}
            {switcher}
          </div>
          <FormMessage state={state} />
        </>
      )}
    </Card>
  )
}

/**
 * A signer for `recipient` when the wallet is that address or `recipient` is one of its context addresses (signed with
 * that context's key), and what to show when it isn't.
 */
export function useSignerFor(recipient: string | null) {
  const { wallet: w, contexts, derived, contextAccount } = useWalletContext()
  const t = useT()
  const master = same(w.address, recipient)
  const context = recipient
    ? (WALLET_CONTEXTS.find(c => same(derived?.[c], recipient)) ?? WALLET_CONTEXTS.find(c => same(contexts[c], recipient)) ?? null)
    : null
  // demo: known at once; Privy: unknown until its seed signature, so it is checked when signing
  const derivedMatches = context && derived ? same(derived[context], recipient) : null
  const ok = master || (!!w.address && context !== null && derivedMatches !== false)
  const shown = context && derived ? derived[context] : w.address
  const problem = !w.ready
    ? null
    : w.error
      ? w.error
      : !recipient
        ? t('common.wallet.noneRegistered')
        : !w.address
          ? w.kind === 'privy'
            ? t('common.wallet.needPrivy')
            : t('common.wallet.needDemo')
          : ok
            ? null
            : t('common.wallet.otherAddress', { recipient, address: shown ?? '' })
  const sign =
    master || !ok || !context
      ? master
        ? w.signTypedData
        : null
      : async (data: StudentTypedData) => {
          const account = await contextAccount(context)
          if (!same(account.address, recipient))
            throw new Error(t('common.wallet.otherAddress', { recipient: recipient ?? '', address: account.address }))
          return account.signTypedData(data as TypedDataDefinition)
        }
  return { sign, problem, ready: w.ready }
}

/** The per-context addresses: which one each part of ELISE uses, as registered and as derived in this browser. */
export function useContextAddresses() {
  const { contexts, derived } = useWalletContext()
  return WALLET_CONTEXTS.map(context => ({ context, registered: contexts[context] ?? null, derived: derived?.[context] ?? null }))
}

/**
 * Why the student's diploma, KTM, scholarships and objections can't be linked on the public chain, with each
 * context's address in the technical details (the registered one; "-" until the wallet is registered).
 */
export function ContextAddresses() {
  const t = useT()
  const rows = useContextAddresses()
  return (
    <Card title={t('common.wallet.contexts.title')} contentClassName="grid gap-3 text-sm" data-section="alamat-terpisah">
      <p className="text-muted-foreground">{t('common.wallet.contexts.note')}</p>
      <TechDetails
        rows={rows.map(r => [
          t(`common.wallet.contexts.${r.context}`),
          r.registered ? (
            <span key={r.context} data-context-address={r.context}>
              {r.registered}
            </span>
          ) : (
            '-'
          ),
        ])}
      />
    </Card>
  )
}
