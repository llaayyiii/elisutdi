'use client'
// The demo wallet: a private key made (or, in demo mode, derived) in this browser and kept in its storage. The key
// never leaves the browser and the portal server only ever sees the address and signatures. Used when the portal has
// no Privy App ID, and in demo mode when the student picks it; labelled "dompet demo" wherever it shows.
import { useEffect, useMemo, useState } from 'react'
import { type Hex, type TypedDataDefinition, toHex } from 'viem'
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from 'viem/accounts'
import { useT } from '@/lib/i18n/client'
import { demoWalletKey } from '@/lib/wallet'
import type { Wallet } from './wallet'

/** Anvil's public development mnemonic. Only used when the server says the portal runs in demo mode (ELISE_DEMO=1). */
const DEV_MNEMONIC = 'test test test test test test test test test test test junk'

const read = (key: string): Hex | null => {
  try {
    const v = window.localStorage.getItem(key)
    return v && /^0x[0-9a-f]{64}$/i.test(v) ? (v as Hex) : null
  } catch {
    return null
  }
}
const write = (key: string, value: Hex | null) => {
  try {
    if (value) window.localStorage.setItem(key, value)
    else window.localStorage.removeItem(key)
  } catch {}
}

export function useDemoWallet({
  login,
  registered,
  devIndex,
}: {
  login: string
  registered: string | null
  devIndex: number | null
}): Wallet {
  const t = useT()
  const key = demoWalletKey(login)
  const [ready, setReady] = useState(false)
  const [secret, setSecret] = useState<Hex | null>(null)
  useEffect(() => {
    setSecret(read(key))
    setReady(true)
  }, [key])
  return useMemo<Wallet>(() => {
    const keep = (k: Hex | null) => {
      write(key, k)
      setSecret(k)
    }
    const account = secret ? privateKeyToAccount(secret) : null
    const need = () => {
      if (!account) throw new Error(t('common.wallet.needDemo'))
      return account
    }
    return {
      kind: 'demo',
      ready,
      address: account?.address ?? null,
      registered,
      error: null,
      retryable: false,
      label: null,
      signedIn: !!account,
      connect: async () => keep(generatePrivateKey()),
      signMessage: message => need().signMessage({ message }),
      signTypedData: data => need().signTypedData(data as TypedDataDefinition),
      // the per-context keys are derived from this browser's key itself (it never leaves the browser)
      seed: async () => {
        need()
        return secret as Hex
      },
      disconnect: async () => keep(null),
      devIndex,
      importDev:
        devIndex === null
          ? null
          : () => {
              const hd = mnemonicToAccount(DEV_MNEMONIC, { addressIndex: devIndex }).getHdKey().privateKey
              if (hd) keep(toHex(hd))
            },
    }
  }, [key, ready, secret, registered, devIndex, t])
}
