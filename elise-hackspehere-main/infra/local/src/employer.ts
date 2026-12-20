// The demo's AI-explanation and employer-API pieces: the plain-language explanation of each seeded governance
// proposal (written by ai-assistant from the decoded call only, stored once by the governance service) and one API
// key for an "HR demo" at services/verify-api, issued fresh each run and printed once (the previous demo key is
// revoked; only hashes are stored).
import type { ConsortiumDeployment } from '@elise/chain'
import { callHash } from '@elise/chain'
import { AI_ASSISTANT_AUDIENCE, signServiceToken, VERIFY_API_AUDIENCE } from '@elise/service-auth'
import type { Hex } from 'viem'
import { call, type Endpoint } from './seed.ts'

const SUPERADMIN = { sub: 'superadmin', role: 'pemerintah', perms: ['superadmin'] } as const
export const DEMO_KEY_LABEL = 'HR demo (simulasi)'

const endpoint = (url: string, secret: string, aud: string): Endpoint => ({
  url,
  token: () => signServiceToken(secret, { ...SUPERADMIN, perms: ['superadmin'], aud }),
})

/** Explains every proposal that has no published explanation yet. Returns how many were added. */
export async function explainProposals(
  governance: Endpoint,
  ai: { url: string; secret: string },
  dep: ConsortiumDeployment,
  programs: Record<string, string>,
): Promise<number> {
  const [state, registry] = await Promise.all([
    call<{ proposals: { id: number; target: Hex; data: Hex }[] }>('GET', [governance, '/state']),
    call<{ labels: Record<string, string>; explanations?: { proposal: number }[] }>('GET', `${governance.url}/public/registry`),
  ])
  const have = new Set((registry.explanations ?? []).map(e => e.proposal))
  const assistant = endpoint(ai.url, ai.secret, AI_ASSISTANT_AUDIENCE)
  let added = 0
  for (const p of state.proposals) {
    if (have.has(p.id)) continue
    const out = await call<{ text: string; origin: 'ai' | 'templat' }>('POST', [assistant, '/governance/explain'], {
      target: p.target,
      data: p.data,
      deployment: {
        council: dep.council,
        anchor: dep.anchor,
        sbt: dep.sbt,
        payments: dep.payments,
        fund: dep.fund,
        cards: dep.cards,
        programCodes: dep.programCodes,
      },
      names: { programs, addresses: registry.labels },
    })
    await call('POST', [governance, `/proposals/${p.id}/explanation`], { ...out, callHash: callHash(p.target, p.data) })
    added++
  }
  return added
}

/** A fresh demo key for the HR demo; earlier demo keys are revoked. The key is returned once. */
export async function issueDemoKey(url: string, secret: string): Promise<string> {
  const admin = endpoint(url, secret, VERIFY_API_AUDIENCE)
  const keys = await call<{ id: string; label: string; revokedAt: string | null }[]>('GET', [admin, '/admin/keys'])
  for (const k of keys) if (k.label === DEMO_KEY_LABEL && !k.revokedAt) await call('POST', [admin, `/admin/keys/${k.id}/revoke`])
  return (await call<{ key: string }>('POST', [admin, '/admin/keys'], { label: DEMO_KEY_LABEL })).key
}

/** The two employers of the demo's "Who checked my data" story. */
export const DEMO_EMPLOYERS = { hiring: 'PT Data Nusantara (simulasi)', logistics: 'PT Contoh Logistik (simulasi)' } as const

/**
 * Employer checks for a fresh story, so a student's "Who checked my data" page isn't empty: PT Data Nusantara checks
 * Siti's diploma stating its purpose, PT Contoh Logistik checks it without one, and PT Data Nusantara checks a KTM.
 * Each employer gets its own key (issued here, never printed). Returns one line per check.
 */
export async function seedEmployerChecks(
  url: string,
  secret: string,
  links: { diploma: string; card?: { link: string; name: string; cardId: number } },
  student: { name: string; tokenId: number },
): Promise<string[]> {
  const admin = endpoint(url, secret, VERIFY_API_AUDIENCE)
  const keyFor = async (label: string): Promise<Endpoint> => {
    const { key } = await call<{ key: string }>('POST', [admin, '/admin/keys'], { label })
    return { url, token: () => key }
  }
  const [hiring, logistics] = await Promise.all([keyFor(DEMO_EMPLOYERS.hiring), keyFor(DEMO_EMPLOYERS.logistics)])
  type Out = { result: { status: { en: string } } }
  const lines: string[] = []
  const purpose = 'Hiring: Junior Data Analyst'
  let r = await call<Out>('POST', [hiring, '/v1/verify'], { package: links.diploma, purpose })
  lines.push(`${DEMO_EMPLOYERS.hiring} checks ${student.name}'s diploma #${student.tokenId} ("${purpose}") → ${r.result.status.en}`)
  r = await call<Out>('POST', [logistics, '/v1/verify'], { package: links.diploma })
  lines.push(`${DEMO_EMPLOYERS.logistics} checks the same diploma without stating a purpose → ${r.result.status.en}`)
  if (links.card) {
    const cardPurpose = 'Internship screening: IT support'
    r = await call<Out>('POST', [hiring, '/v1/verify'], { package: links.card.link, purpose: cardPurpose })
    lines.push(`${DEMO_EMPLOYERS.hiring} checks ${links.card.name}'s KTM #${links.card.cardId} ("${cardPurpose}") → ${r.result.status.en}`)
  }
  return lines
}
