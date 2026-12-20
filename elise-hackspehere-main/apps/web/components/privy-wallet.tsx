'use client'
import { contextSeedMessage, contextSeedOf } from '@elise/hashing/contexts'
// The student's wallet as a Privy embedded wallet: the student signs in to Privy with their email (separate from the
// portal login), the Ethereum wallet is created on demand, and every signature is made inside Privy. ELISE never sees
// a key; the portal gets the address (registered with a signature, like any wallet) and signatures. Loaded only when
// the portal has a Privy App ID; it reports its state up to WalletProvider instead of wrapping the page.
import {
  PrivyProvider,
  type SignTypedDataParams,
  useCreateWallet,
  useLogin,
  useLogout,
  usePrivy,
  useSignMessage,
  useSignTypedData,
  useWallets,
} from '@privy-io/react-auth'
import { useTheme } from 'next-themes'
import { useEffect, useMemo, useRef, useState } from 'react'
import { getAddress, type Hex } from 'viem'
import { useT } from '@/lib/i18n/client'
import type { T } from '@/lib/i18n/messages'
import { asSignature, privyTypedData } from '@/lib/signing'
import { privyOriginAllowed } from '@/lib/wallet'
import type { Wallet } from './wallet'

/** How long Privy may take to start before the card says it can't be reached. */
const READY_TIMEOUT_MS = 15_000

/** Privy's error codes when the user simply closes the modal: not worth a message. */
const CLOSED = new Set(['exited_auth_flow', 'exited_link_flow', 'user_exited_set_password_flow'])

/** Reads the app's public config (as the Privy SDK does) to tell a blocked origin apart from a slow network. */
async function checkOrigin(appId: string, t: T): Promise<string | null> {
  try {
    const res = await fetch(`https://auth.privy.io/api/v1/apps/${encodeURIComponent(appId)}`, { headers: { 'privy-app-id': appId } })
    if (!res.ok) return res.status === 404 ? t('common.wallet.privy.appNotFound') : null
    const app = (await res.json()) as { allowed_domains?: unknown }
    return privyOriginAllowed(app.allowed_domains, window.location.origin)
      ? null
      : t('common.wallet.privy.originBlocked', { origin: window.location.origin })
  } catch {
    return null // unreachable: the ready timeout below says so if the SDK can't start either
  }
}

type Props = { appId: string; registered: string | null; onChange: (w: Wallet) => void }

export default function PrivyWallet({ appId, ...props }: Props) {
  const { resolvedTheme } = useTheme()
  const t = useT()
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ['email'],
        appearance: {
          theme: resolvedTheme === 'dark' ? 'dark' : 'light',
          accentColor: '#0647b3',
          landingHeader: t('common.wallet.title'),
          loginMessage: t('common.wallet.privy.loginMessage'),
          walletChainType: 'ethereum-only',
        },
        // the wallet is made when the student asks for it (Connect wallet), not at every Privy login
        embeddedWallets: { ethereum: { createOnLogin: 'off' }, showWalletUIs: true },
      }}
    >
      <Bridge appId={appId} {...props} />
    </PrivyProvider>
  )
}

const messageOf = (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e))

function Bridge({ appId, registered, onChange }: Props) {
  const { ready, authenticated, user } = usePrivy()
  const { wallets, ready: walletsReady } = useWallets()
  const { createWallet } = useCreateWallet()
  const { signMessage } = useSignMessage()
  const { signTypedData } = useSignTypedData()
  const { logout } = useLogout()
  const t = useT()
  const unreachable = t('common.wallet.privy.unreachable')
  const [error, setError] = useState<string | null>(null)
  // seed of the per-context keys, from one signature per address (deterministic, so the same on every device)
  const seeds = useRef(new Map<string, Hex>())
  // a problem with this origin or the app itself; unlike a login error it doesn't go away by trying again
  const [blocked, setBlocked] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void checkOrigin(appId, t).then(problem => {
      if (live) setBlocked(problem)
    })
    return () => {
      live = false
    }
  }, [appId, t])
  // set while "Connect wallet" waits for the email login to finish, so the wallet is created right after it
  const wantWallet = useRef(false)

  const embedded = wallets.find(w => w.walletClientType === 'privy' && w.type === 'ethereum') ?? null
  // the embedded wallet on the Privy account, even before it is connected in this tab
  const linked = user?.linkedAccounts.find(
    a => a.type === 'wallet' && 'walletClientType' in a && a.walletClientType === 'privy' && 'chainType' in a && a.chainType === 'ethereum',
  )
  const addressRaw = embedded?.address ?? (linked && 'address' in linked ? linked.address : null)
  const address = addressRaw ? getAddress(addressRaw) : null

  const ensureWallet = async () => {
    try {
      await api.current.createWallet()
    } catch (e) {
      // "already has an embedded wallet" means there is nothing to create
      if (!/already/i.test(messageOf(e))) setError(t('common.wallet.privy.createFailed', { detail: messageOf(e) }))
    }
  }

  const { login } = useLogin({
    onComplete: ({ user: u }) => {
      if (!wantWallet.current) return
      wantWallet.current = false
      const has = u.linkedAccounts.some(a => a.type === 'wallet' && 'walletClientType' in a && a.walletClientType === 'privy')
      if (!has) void ensureWallet()
    },
    onError: code => {
      wantWallet.current = false
      if (!CLOSED.has(code)) setError(t('common.wallet.privy.loginFailed', { code }))
    },
  })

  // the latest Privy functions, read when the student acts (they are rebuilt on every render)
  const api = useRef({ login, createWallet, signMessage, signTypedData, logout, ensureWallet })
  api.current = { login, createWallet, signMessage, signTypedData, logout, ensureWallet }

  // Privy never becoming ready means its servers can't be reached from this browser (a blocked origin is caught above)
  useEffect(() => {
    if (ready) return
    const timer = setTimeout(() => setError(unreachable), READY_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [ready, unreachable])
  useEffect(() => {
    if (ready) setError(e => (e === unreachable ? null : e))
  }, [ready, unreachable])

  const wallet = useMemo<Wallet>(() => {
    const need = () => {
      if (!address) throw new Error(t('common.wallet.needPrivy'))
      return address
    }
    const email = user?.email?.address ?? null
    return {
      kind: 'privy',
      ready: !!blocked || (ready && (!authenticated || walletsReady)),
      address,
      registered,
      error: blocked ?? error,
      retryable: !blocked && !!error && error !== unreachable,
      label: email,
      signedIn: authenticated,
      connect: async () => {
        setError(null)
        if (!authenticated) {
          wantWallet.current = true
          api.current.login({ loginMethods: ['email'] })
        } else if (!address) await api.current.ensureWallet()
      },
      signMessage: async message => {
        const from = need()
        const { signature } = await api.current.signMessage(
          { message },
          { address: from, uiOptions: { title: t('common.wallet.privy.registerTitle'), buttonText: t('common.wallet.privy.sign') } },
        )
        return asSignature(signature)
      },
      signTypedData: async data => {
        const from = need()
        const { signature } = await api.current.signTypedData(privyTypedData(data) as SignTypedDataParams, {
          address: from,
          uiOptions: { title: t('common.wallet.privy.signTitle'), buttonText: t('common.wallet.privy.sign') },
        })
        return asSignature(signature)
      },
      seed: async () => {
        const from = need()
        const known = seeds.current.get(from)
        if (known) return known
        const { signature } = await api.current.signMessage(
          { message: contextSeedMessage(from) },
          { address: from, uiOptions: { title: t('common.wallet.privy.unlockTitle'), buttonText: t('common.wallet.privy.sign') } },
        )
        const seed = contextSeedOf(asSignature(signature))
        seeds.current.set(from, seed)
        return seed
      },
      disconnect: async () => {
        seeds.current.clear()
        await api.current.logout()
      },
      devIndex: null,
      importDev: null,
    }
  }, [ready, authenticated, walletsReady, address, registered, error, blocked, user?.email?.address, unreachable, t])

  useEffect(() => onChange(wallet), [wallet, onChange])
  return null
}
