// The student's wallet around a page: reads the portal config on the server (Privy App ID, demo mode, the demo
// story's dev key index) and the per-context addresses registered on the account, and hands the public parts to the
// client WalletProvider.
import { programIdOf } from '@elise/chain'
import type { ReactNode } from 'react'
import { portalDb } from '@/lib/auth'
import { config } from '@/lib/config'
import { DEMO_WALLET_INDEX } from '@/lib/db'
import type { PortalUser } from '@/lib/permissions'
import { WalletProvider } from './wallet'

export async function StudentWallet({ user, children }: { user: PortalUser; children: ReactNode }) {
  const c = config()
  const contexts = await (await portalDb()).contextWallets(user.id)
  return (
    <WalletProvider
      login={user.login}
      registered={user.wallet}
      contexts={contexts}
      programId={programIdOf(user.program ?? '')}
      devIndex={c.demo ? (DEMO_WALLET_INDEX[user.login] ?? null) : null}
      privyAppId={c.privyAppId}
      demo={c.demo}
    >
      {children}
    </WalletProvider>
  )
}
