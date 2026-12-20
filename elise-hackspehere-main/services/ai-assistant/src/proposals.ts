// D. Plain-language explanation of a governance proposal, written once when the proposal is created. The model sees
// only the decoded call: contract, function, template, arguments, and the names configuration gives the institutions
// they affect. The proposer's free-text reason never reaches it (the request is refused if one is attached): a reason
// may be written to sway readers, and the explanation exists to say what the call does whatever the reason claims.
// A call outside the templates gets the fixed template text without a model call.

import {
  actionClaims,
  allowedNumbers,
  FAILURE_TEXT,
  foreignLinks,
  type GuardContext,
  guardedCall,
  looksEnglish,
  object,
  rawIdentifiers,
  type Schema,
  sentenceCount,
  UNTRUSTED_RULE,
  unknownNumbers,
  untrusted,
} from '@elise/ai-guard'
import {
  decodeCall,
  type GovernedDeployment,
  type ProposalFacts,
  type ProposalNames,
  proposalFacts,
  type TemplateId,
  templateProposalExplanation,
} from '@elise/chain'
import { getAddress, type Hex, isAddress } from 'viem'

export type ProposalInput = { target: Hex; data: Hex; deployment: GovernedDeployment; names: ProposalNames }
export type ProposalExplanation = { text: string; origin: 'ai' | 'templat'; note: string | null; facts: ProposalFacts }

/** What the contracts are for, in plain words (the facts name both). */
const CONTRACT_ROLE: Record<string, string> = {
  GovernanceCouncil: 'dewan tata kelola',
  AcademicAnchor: 'pencatatan laporan akademik, kunci kampus, dan jeda pencatatan',
  DiplomaSBT: 'ijazah digital',
  PaymentLedger: 'catatan pembayaran mahasiswa',
  EducationFund: 'penyaluran dana beasiswa',
  StudentCardRegistry: 'KTM digital',
}

/** Words an explanation must contain to have said what the call does (all of each group: one alternative per regex). */
export const EFFECT_WORDS: Record<TemplateId, RegExp[]> = {
  registerProgram: [/prodi/i, /(daftar|catat)/i],
  rotateIssuer: [/kunci/i, /(ganti|baru)/i],
  suspendIssuer: [/kunci/i, /(beku|tidak (bisa|dapat|boleh) (lagi )?mencatat|berhenti mencatat|henti)/i],
  grantBank: [/bank/i, /(izin|boleh|dapat|bisa|berwenang|hak)/i, /(catat|pembayaran)/i],
  revokeBank: [/bank/i, /(henti|tidak (lagi|bisa|boleh|dapat)|cabut)/i],
  grantFunder: [/(pemberi dana|beasiswa)/i, /(izin|boleh|dapat|bisa|berwenang|hak)/i],
  revokeFunder: [/(pemberi dana|beasiswa)/i, /(henti|tidak (lagi|bisa|boleh|dapat)|cabut)/i],
  setCardMaxValidity: [/(KTM|kartu)/i, /masa berlaku/i],
  unpause: [/jeda/i, /(akhir|berjalan (lagi|kembali)|dilanjutkan|dibuka|selesai)/i],
  pauseUntil: [/(jeda|henti)/i, /(pencatatan|mencatat)/i],
}

const SCHEMA: Schema = object({ penjelasanUsulan: { type: 'string', maxLength: 700 } })

export function factsText(f: ProposalFacts): string {
  return [
    `Kontrak: ${f.contract}${CONTRACT_ROLE[f.contract] ? ` (${CONTRACT_ROLE[f.contract]})` : ''}`,
    `Fungsi: ${f.fn}`,
    `Templat: ${f.title}`,
    `Efek menurut templat: ${f.effect}`,
    `Argumen: ${f.args.length ? f.args.map(a => `${a.name} = ${a.value}`).join('; ') : 'tidak ada'}`,
    `Lembaga terdampak: ${f.institutions.length ? f.institutions.join('; ') : 'tidak disebut namanya (berlaku untuk seluruh jaringan ELISE atau alamat tanpa nama)'}`,
  ].join('\n')
}

const SYSTEM = [
  'Anda menulis penjelasan singkat dalam bahasa Indonesia sederhana untuk publik tentang SATU usulan dewan tata kelola jaringan ELISE.',
  'Sumber Anda HANYA fakta hasil decode data usulan di bawah. Anda tidak diberi alasan pengusul dan tidak boleh menebaknya.',
  'Tulis 2–3 kalimat: apa yang berubah bila usulan ini dijalankan, dan lembaga mana yang terdampak (tulis namanya persis seperti di fakta).',
  'Jangan menulis alamat (0x…), hash, nama kontrak atau fungsi teknis, atau angka yang tidak ada di fakta. Jangan menilai usulan baik atau buruk, jangan menyebut alasan atau motif. Tanpa tautan.',
  UNTRUSTED_RULE,
].join('\n')

/** Problems with a model's explanation of `f`; empty when it may be shown. */
export function proposalProblems(text: string, f: ProposalFacts): string[] {
  const problems: string[] = []
  if (!f.template) return ['usulan di luar templat tidak dijelaskan model']
  const missing = EFFECT_WORDS[f.template].filter(re => !re.test(text))
  if (missing.length) problems.push('tidak menyebut efek usulan')
  const lower = text.toLowerCase()
  for (const inst of f.institutions) {
    const parts = inst
      .split(/\s*·\s*/)
      .map(p => p.trim().toLowerCase())
      .filter(p => p.length > 2)
    if (!parts.some(p => lower.includes(p))) problems.push(`tidak menyebut lembaga terdampak (${inst})`)
  }
  const nums = unknownNumbers(text, allowedNumbers(factsText(f)))
  if (nums.length) problems.push(`angka tidak ada di fakta: ${nums.slice(0, 3).join(', ')}`)
  if (/0x[0-9a-f]{3,}/i.test(text) || rawIdentifiers(text).length) problems.push('memuat alamat atau nomor identitas')
  if (foreignLinks(text, []).length) problems.push('memuat tautan')
  if (/\b(alasan|motif|diduga|dicurigai)\b/i.test(text)) problems.push('menebak alasan usulan')
  if (actionClaims(text).length) problems.push('mengaku melakukan aksi')
  const n = sentenceCount(text)
  if (n < 1 || n > 4) problems.push(`${n} kalimat`)
  if (looksEnglish(text)) problems.push('bukan bahasa Indonesia')
  return problems
}

export async function explainProposal(ctx: GuardContext, input: ProposalInput): Promise<ProposalExplanation> {
  const facts = proposalFacts(decodeCall(input.deployment, input.target, input.data), input.names)
  const fallback = templateProposalExplanation(facts)
  if (!facts.template) return { text: fallback, origin: 'templat', note: 'panggilan di luar templat: tidak dikirim ke model', facts }
  const r = await guardedCall<{ penjelasanUsulan: string }>(
    { ...ctx, feature: 'penjelasan-usulan' },
    {
      system: SYSTEM,
      prompt: `FAKTA:\n${untrusted('data usulan hasil decode', factsText(facts))}`,
      schema: SCHEMA,
      maxTokens: 700,
    },
    x => proposalProblems(x.penjelasanUsulan, facts),
  )
  return r.ok
    ? { text: r.value.penjelasanUsulan.trim(), origin: 'ai', note: null, facts }
    : { text: fallback, origin: 'templat', note: `${FAILURE_TEXT[r.reason]}: ${r.detail}`, facts }
}

// ---- the request, checked: only the call, the deployment it is read against, and configured names ----

const isHex = (v: unknown, bytes?: number): v is Hex =>
  typeof v === 'string' && (bytes === undefined ? /^0x([0-9a-fA-F]{2})*$/.test(v) : new RegExp(`^0x[0-9a-fA-F]{${bytes * 2}}$`).test(v))
const NAME_RE = /^[\p{L}\p{M}0-9 .,'()&/·-]{2,120}$/u

/** The explain request's body, or an Indonesian message. A reason (or any other field) is refused, never dropped silently. */
export function parseProposalInput(raw: unknown): ProposalInput | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Kirim {target, data, deployment, names}'
  const r = raw as Record<string, unknown>
  for (const k of Object.keys(r)) {
    if (/^(reason|alasan|description|deskripsi)$/i.test(k)) return 'Alasan pengusul tidak pernah dikirim ke AI; kirim hanya data usulan'
    if (!['target', 'data', 'deployment', 'names'].includes(k)) return `Field tidak dikenal: ${k.slice(0, 30)}`
  }
  if (!isHex(r.target, 20)) return 'target harus alamat'
  if (!isHex(r.data) || r.data.length < 10 || r.data.length > 4 + 2 * 4096) return 'data harus calldata hex'
  const d = (r.deployment ?? {}) as Record<string, unknown>
  const keys = ['council', 'anchor', 'sbt', 'payments', 'fund', 'cards'] as const
  if (!keys.every(k => typeof d[k] === 'string' && isAddress(d[k] as string, { strict: false }))) return 'deployment tidak lengkap'
  const codes = d.programCodes
  if (!Array.isArray(codes) || codes.length > 100 || !codes.every(c => typeof c === 'string' && /^[A-Z0-9/_-]{2,60}$/.test(c)))
    return 'programCodes tidak valid'
  const n = (r.names ?? {}) as { programs?: unknown; addresses?: unknown }
  const programs: Record<string, string> = {}
  const addresses: Record<string, string> = {}
  for (const [k, v] of Object.entries((n.programs ?? {}) as Record<string, unknown>).slice(0, 100)) {
    if (!codes.includes(k) || typeof v !== 'string' || !NAME_RE.test(v.trim()) || /\d{5,}/.test(v))
      return `nama prodi ${k.slice(0, 30)} tidak valid`
    programs[k] = v.trim()
  }
  for (const [k, v] of Object.entries((n.addresses ?? {}) as Record<string, unknown>).slice(0, 100)) {
    if (!isAddress(k, { strict: false }) || typeof v !== 'string' || !NAME_RE.test(v.trim()) || /\d{5,}/.test(v))
      return `nama lembaga untuk ${k.slice(0, 12)} tidak valid`
    addresses[getAddress(k).toLowerCase()] = v.trim()
  }
  return {
    target: r.target,
    data: r.data,
    deployment: Object.fromEntries([...keys.map(k => [k, getAddress(d[k] as string)]), ['programCodes', codes]]) as GovernedDeployment,
    names: { programs, addresses },
  }
}
