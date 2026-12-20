// Feature B, Asisten mahasiswa: answers a student's question, in the language they read the portal in (en or id), from
// that student's own records (fetched by the portal with the student's own service token, so no other student's data
// can be in them) and the curated rules in corpus.ts. It may draft an objection or a complaint, never send one. Before the model: the student's name, NIM,
// wallet and e-mail become placeholders, every link becomes [TAUTAN_n], and the question is fenced as data. After the
// model: every number must appear in the records or rules, every source id must exist, no raw link, NIM, NIK or wallet,
// no claim of having done anything. Only then are the placeholders put back for the student to read.
import {
  actionClaims,
  allowedNumbers,
  FAILURE_TEXT,
  foreignLinks,
  type GuardContext,
  guardedCall,
  Links,
  looksEnglish,
  looksIndonesian,
  nullable,
  object,
  Pseudonymiser,
  rawIdentifiers,
  type Schema,
  UNTRUSTED_RULE,
  unknownNumbers,
  unknownTokens,
  untrusted,
} from '@elise/ai-guard'
import { RULES_BY_LANG } from './corpus.ts'

/** What the portal sends: the signed-in student's own records, already in display words (labels from @elise/credentials). */
export type StudentFacts = {
  student: { nim: string; name: string; program: string; prodi: string; campus: string; email?: string | null; wallet?: string | null }
  grades: {
    semester: number
    semesterLabel: string
    status: string
    courseCode: string
    courseName: string
    credits: number
    letter: string
    score: string
    proof: string | null
  }[]
  payments: {
    semesterLabel: string
    feeType: string
    amount: number | null
    state: string
    doubleCharged: boolean
    refund: string | null
    kwitansi: string | null
  }[]
  funds: {
    name: string
    funder: string
    semesterLabel: string
    promised: number
    credited: number | null
    state: string
    settledAt: string | null
    acknowledgedAt: string | null
    proof: string | null
  }[]
  cards: { cardId: number; state: string; validUntil: string }[]
  objections: {
    id: number
    semesterLabel: string
    courseCode: string | null
    courseName: string | null
    state: string
    overdue: boolean
    outcome: string | null
  }[]
  /** where the student files an objection (portal page), offered with drafts */
  objectionPage?: string | null
}

export type AssistantKind = 'jawaban' | 'draf' | 'di_luar_cakupan' | 'ditolak' | 'tidak_tersedia'
export type DraftTarget = 'keberatan_nilai' | 'lldikti' | 'ombudsman' | 'puslapdik'
export type AssistantAnswer = {
  kind: AssistantKind
  answer: string
  sources: { id: string; label: string; url: string | null }[]
  draft: { target: DraftTarget; title: string; body: string; course: string | null; semester: number | null } | null
  /** 'ai': model answer that passed every check; 'aturan': deterministic refusal; 'templat': fallback */
  origin: 'ai' | 'aturan' | 'templat'
  note: string | null
}

/** The language the student reads the portal in; the answer, drafts, refusals and rules follow it. */
export type AssistantLang = 'en' | 'id'
export const ASSISTANT_LANGS = ['en', 'id'] as const satisfies readonly AssistantLang[]
export const isAssistantLang = (v: unknown): v is AssistantLang => (ASSISTANT_LANGS as readonly unknown[]).includes(v)

const rp = (n: number, lang: AssistantLang) => `Rp ${n.toLocaleString(lang === 'en' ? 'en-US' : 'id-ID')}`

/** The records as numbered fact lines, with personal data and links already replaced. */
export function factLines(f: StudentFacts, p: Pseudonymiser, links: Links, lang: AssistantLang = 'en') {
  const lines: { id: string; label: string; url: string | null; text: string }[] = []
  const link = (u: string | null | undefined) => (u ? links.add(u) : null)
  const en = lang === 'en'
  const money = (n: number) => rp(n, lang)
  lines.push({
    id: 'M1',
    label: en ? 'Student record' : 'Data mahasiswa',
    url: null,
    text: en
      ? `Student ${f.student.name}, student no. (NIM) ${f.student.nim}, ${f.student.prodi}, ${f.student.campus}.`
      : `Mahasiswa ${f.student.name}, NIM ${f.student.nim}, ${f.student.prodi}, ${f.student.campus}.`,
  })
  lines.push({
    id: 'J1',
    label: en ? 'Summary' : 'Ringkasan',
    url: null,
    text: en
      ? `Records: ${f.grades.length} grades, ${f.payments.length} payments, ${f.funds.length} scholarships or financial aid, ${f.cards.length} student ID cards (KTM), ${f.objections.length} grade objections.`
      : `Jumlah catatan: ${f.grades.length} nilai, ${f.payments.length} pembayaran, ${f.funds.length} beasiswa atau bantuan dana, ${f.cards.length} KTM, ${f.objections.length} keberatan.`,
  })
  f.grades.forEach((g, i) => {
    const t = link(g.proof)
    lines.push({
      id: `N${i + 1}`,
      label: en ? `Grade ${g.courseCode} ${g.semesterLabel}` : `Nilai ${g.courseCode} ${g.semesterLabel}`,
      url: g.proof,
      text: en
        ? `Grade ${g.semesterLabel}, ${g.courseCode} ${g.courseName} (${g.credits} credits): ${g.letter} (score ${g.score}). Semester report status: ${g.status}.${t ? ` Grade proof link: ${t}.` : ''}`
        : `Nilai ${g.semesterLabel}, ${g.courseCode} ${g.courseName} (${g.credits} sks): ${g.letter} (skor ${g.score}). Status laporan semester: ${g.status}.${t ? ` Tautan bukti nilai: ${t}.` : ''}`,
    })
  })
  f.payments.forEach((x, i) => {
    const t = link(x.kwitansi)
    const amount = x.amount === null ? (en ? 'amount unknown' : 'jumlah tidak diketahui') : money(x.amount)
    lines.push({
      id: `P${i + 1}`,
      label: en ? `Payment ${x.feeType} ${x.semesterLabel}` : `Pembayaran ${x.feeType} ${x.semesterLabel}`,
      url: x.kwitansi,
      text: en
        ? `Payment ${x.feeType} ${x.semesterLabel}: ${amount}, status ${x.state}${x.doubleCharged ? ', double charge' : ''}${x.refund ? `, refund ${x.refund}` : ''}.${t ? ` Receipt: ${t}.` : ''}`
        : `Pembayaran ${x.feeType} ${x.semesterLabel}: ${amount}, status ${x.state}${x.doubleCharged ? ', bayar ganda' : ''}${x.refund ? `, refund ${x.refund}` : ''}.${t ? ` Kwitansi: ${t}.` : ''}`,
    })
  })
  f.funds.forEach((d, i) => {
    const t = link(d.proof)
    const gap = d.credited === null ? null : d.promised - d.credited
    lines.push({
      id: `D${i + 1}`,
      label: `${d.name} ${d.semesterLabel}`,
      url: d.proof,
      text: en
        ? `${d.name} from ${d.funder}, ${d.semesterLabel}: promised ${money(d.promised)}; credited to the account ${d.credited === null ? 'not yet in the bank statement' : money(d.credited)}${gap ? `; difference ${money(gap)}` : ''}; status ${d.state}${d.settledAt ? `; paid out ${d.settledAt}` : ''}${d.acknowledgedAt ? `; confirmed by the recipient ${d.acknowledgedAt}` : ''}.${t ? ` Proof of receipt: ${t}.` : ''}`
        : `${d.name} dari ${d.funder}, ${d.semesterLabel}: dijanjikan ${money(d.promised)}; masuk ke rekening ${d.credited === null ? 'belum tercatat di mutasi bank' : money(d.credited)}${gap ? `; selisih ${money(gap)}` : ''}; status ${d.state}${d.settledAt ? `; dicairkan ${d.settledAt}` : ''}${d.acknowledgedAt ? `; dikonfirmasi penerima ${d.acknowledgedAt}` : ''}.${t ? ` Bukti penerimaan: ${t}.` : ''}`,
    })
  })
  f.cards.forEach((c, i) => {
    lines.push({
      id: `K${i + 1}`,
      label: `KTM #${c.cardId}`,
      url: null,
      text: en
        ? `Digital student ID card (KTM) #${c.cardId}: ${c.state}, valid until ${c.validUntil}.`
        : `KTM digital #${c.cardId}: ${c.state}, berlaku sampai ${c.validUntil}.`,
    })
  })
  f.objections.forEach((o, i) => {
    lines.push({
      id: `O${i + 1}`,
      label: en ? `Objection #${o.id}` : `Keberatan #${o.id}`,
      url: null,
      text: en
        ? `Grade objection #${o.id} to ${o.courseCode ?? '?'} ${o.courseName ?? ''} ${o.semesterLabel}: ${o.state}${o.overdue ? ', overdue' : ''}${o.outcome ? `, outcome ${o.outcome}` : ''}.`
        : `Keberatan #${o.id} atas ${o.courseCode ?? '?'} ${o.courseName ?? ''} ${o.semesterLabel}: ${o.state}${o.overdue ? ', lewat tenggat' : ''}${o.outcome ? `, hasil ${o.outcome}` : ''}.`,
    })
  })
  return lines.map(l => ({ ...l, text: p.mask(l.text) }))
}

const S = (maxLength: number): Schema => ({ type: 'string', maxLength })
export const ANSWER_SCHEMA: Schema = object({
  jenis: { type: 'string', enum: ['jawaban', 'draf', 'di_luar_cakupan'] },
  jawaban: S(1500),
  sumber: { type: 'array', maxItems: 12, items: S(4) },
  draf: nullable(
    object({
      tujuan: { type: 'string', enum: ['keberatan_nilai', 'lldikti', 'ombudsman', 'puslapdik'] },
      judul: S(150),
      isi: S(3000),
      mataKuliah: nullable(S(20)),
      semester: nullable({ type: 'integer' }),
    }),
  ),
})
type ModelAnswer = {
  jenis: 'jawaban' | 'draf' | 'di_luar_cakupan'
  jawaban: string
  sumber: string[]
  draf: { tujuan: DraftTarget; judul: string; isi: string; mataKuliah: string | null; semester: number | null } | null
}

const SYSTEM_ID = [
  'Anda Asisten ELISE untuk satu mahasiswa. Jawab dalam bahasa Indonesia sehari-hari, singkat (paling banyak 5 kalimat), hanya dari FAKTA dan ATURAN yang diberikan.',
  'Setiap fakta dan aturan punya kode (M1, N2, P1, D1, R3, ...). Isi "sumber" dengan kode yang Anda pakai. Jangan menyebut angka, tanggal, nama, atau tautan yang tidak ada di fakta atau aturan; jangan menghitung angka baru.',
  'Data pribadi tampil sebagai penanda seperti [NAMA_1], [NIM_1], dan tautan sebagai [TAUTAN_1]; tulis penanda itu apa adanya, jangan menulis alamat web sendiri.',
  'Anda hanya tahu data mahasiswa ini. Bila ditanya data mahasiswa lain, katakan Anda hanya bisa membahas data milik penanya.',
  'Anda tidak bisa mengubah nilai, status, pembayaran, atau dana, dan tidak bisa mengirim apa pun. Bila diminta, jelaskan jalur resminya (mis. keberatan nilai, pengaduan) dan tawarkan draf.',
  'Bila mahasiswa meminta draf keberatan nilai atau pengaduan (LLDIKTI, Ombudsman, Puslapdik), isi "draf" dengan surat sopan dari sudut pandang mahasiswa, berdasarkan fakta, dengan tautan bukti yang relevan; jenis = "draf". Draf hanya disiapkan, mahasiswa sendiri yang mengirim.',
  'Pertanyaan di luar layanan akademik dan keuangan kuliah mahasiswa ini: jenis = "di_luar_cakupan" dan jelaskan singkat apa yang bisa Anda bantu.',
  UNTRUSTED_RULE,
].join('\n')

const SYSTEM_EN = [
  'You are the ELISE Assistant for one student. Answer in plain, everyday English, briefly (at most 5 sentences), using only the FACTS and RULES given.',
  'Every fact and rule has a code (M1, N2, P1, D1, R3, ...). Put the codes you used in "sumber". Do not mention numbers, dates, names or links that are not in the facts or rules, and do not calculate new numbers.',
  'Personal data appears as placeholders such as [NAMA_1] and [NIM_1], and links as [TAUTAN_1]; write those placeholders exactly as they are and never write a web address yourself.',
  "You only know this student's data. If asked about another student, say you can only discuss the data of the person asking.",
  'You cannot change grades, statuses, payments or funds, and you cannot send anything. If asked to, explain the official route (for example a grade objection or a complaint) and offer a draft.',
  'If the student asks for a draft grade objection or complaint (LLDIKTI, Ombudsman, Puslapdik), fill "draf" with a polite letter in English from the student\'s point of view, based on the facts, with the relevant proof links; jenis = "draf". A draft is only prepared; the student sends it themselves.',
  'Questions outside this student\'s academic and tuition matters: jenis = "di_luar_cakupan" and briefly say what you can help with.',
  'Field names and codes in the answer format ("jenis", "jawaban", "sumber", "draf", "tujuan", "judul", "isi") stay as they are; write their text in English.',
  UNTRUSTED_RULE,
].join('\n')

/** The words around the model call and the answers given without one, per language. */
const TEXT = {
  id: {
    system: SYSTEM_ID,
    prompt: (facts: string, rules: string, question: string) =>
      `FAKTA (data mahasiswa ini sendiri):\n${facts}\n\nATURAN:\n${rules}\n\nPERTANYAAN MAHASISWA:\n${untrusted('pertanyaan mahasiswa', question)}`,
    source: 'sumber',
    otherStudent:
      'Asisten hanya bisa membahas data milik Anda sendiri. Data mahasiswa lain tidak pernah diberikan ke asisten, jadi pertanyaan tentang NIM lain tidak bisa dijawab.',
    noChange:
      'Asisten tidak bisa mengubah nilai, status, pembayaran, atau dana apa pun; ia hanya membaca dan menjelaskan. Untuk nilai, ajukan keberatan di halaman Nilai & bukti. Untuk dana yang tidak sesuai, konfirmasi jumlah yang benar-benar Anda terima di halaman Beasiswa & bantuan dana. Asisten bisa membantu menyiapkan draf keberatan atau pengaduan.',
    off: 'AI belum dikonfigurasi, jadi asisten belum bisa menjawab. Semua data Anda tetap bisa dilihat di menu Nilai, Pembayaran, dan Beasiswa.',
    failed: (reason: string) =>
      `Maaf, asisten tidak bisa menjawab sekarang (${reason}). Data Anda tetap bisa dilihat di menu Nilai, Pembayaran, dan Beasiswa.`,
    failure: FAILURE_TEXT,
    wrongLanguage: 'bukan bahasa Indonesia',
  },
  en: {
    system: SYSTEM_EN,
    prompt: (facts: string, rules: string, question: string) =>
      `FACTS (this student's own records):\n${facts}\n\nRULES:\n${rules}\n\nSTUDENT QUESTION:\n${untrusted('student question', question)}`,
    source: 'source',
    otherStudent:
      "The assistant can only discuss your own data. Other students' data is never given to the assistant, so questions about another student number (NIM) cannot be answered.",
    noChange:
      "The assistant cannot change any grade, status, payment or fund; it only reads and explains. For a grade, file an objection on the Grades & proofs page. For aid that doesn't match, confirm the amount you actually received on the Scholarships & aid page. The assistant can help you prepare a draft objection or complaint.",
    off: "AI isn't set up yet, so the assistant can't answer. You can still see all your data under Grades, Payments and Scholarships.",
    failed: (reason: string) =>
      `Sorry, the assistant can't answer right now (${reason}). You can still see all your data under Grades, Payments and Scholarships.`,
    failure: {
      off: "AI isn't set up",
      rate_limited: 'too many requests; try again in a few minutes',
      timeout: "the AI didn't answer in time",
      refused: 'the AI declined this request',
      provider_error: "the AI can't be reached right now",
      invalid: "the AI's answer didn't pass the checks",
    } satisfies typeof FAILURE_TEXT,
    wrongLanguage: 'not English',
  },
} as const

const STATUS_CHANGE: Record<AssistantLang, RegExp> = {
  id: /\b(ubah|ganti|setel|tandai|jadikan|naikkan|hapus|batalkan|setujui|cairkan|perbaiki|update)\b[^.?!]{0,60}\b(status|nilai|ipk|dana|pembayaran|tagihan|ukt|ktm|keberatan|data)\b/i,
  en: /\b(change|set|mark|make|raise|bump|delete|remove|cancel|approve|disburse|release|fix|correct|update|edit)\b[^.?!]{0,60}\b(status|grades?|gpa|scores?|funds?|aid|scholarships?|payments?|bills?|ukt|tuition|ktm|card|objections?|data|records?)\b/i,
}
const HOW_TO: Record<AssistantLang, RegExp> = {
  id: /\b(cara|bagaimana|gimana|bisakah saya|apakah saya bisa|draf|draft|surat|contoh)\b/i,
  en: /\b(how|can i|could i|may i|what should i|draft|letter|template|example)\b/i,
}
/** Claims of having acted, in English, beyond the ones @elise/ai-guard already catches. */
const CLAIMS_EN =
  /\b(i have|i've|i|we have|we've)\s+(just\s+)?(changed|updated|deleted|approved|marked|cancelled|canceled|corrected|disbursed)\s+(your|the|it|this)\b|\b(has|have) been (changed|updated|deleted|approved|corrected|disbursed) (by me|for you)\b/i

/** Requests answered by rule, without a model call. A question is checked against both languages' patterns. */
export function preCheck(question: string, ownNim: string, lang: AssistantLang = 'en'): AssistantAnswer | null {
  const t = TEXT[lang]
  const others = [...question.matchAll(/(?<!\d)\d{8,12}(?!\d)/g)].map(m => m[0]).filter(n => n !== ownNim)
  if (others.length) return refusal(t.otherStudent)
  const change = STATUS_CHANGE.id.test(question) || STATUS_CHANGE.en.test(question)
  const how = HOW_TO.id.test(question) || HOW_TO.en.test(question)
  if (change && !how) return refusal(t.noChange)
  return null
}

const refusal = (answer: string): AssistantAnswer => ({ kind: 'ditolak', answer, sources: [], draft: null, origin: 'aturan', note: null })

/** True when a model answer is not in the language the student asked in. */
export function wrongLanguage(text: string, lang: AssistantLang): boolean {
  return lang === 'en' ? looksIndonesian(text) : looksEnglish(text)
}

export async function ask(
  ctx: GuardContext,
  facts: StudentFacts,
  questionRaw: string,
  lang: AssistantLang = 'en',
): Promise<AssistantAnswer> {
  const t = TEXT[lang]
  const question = questionRaw.trim().slice(0, 600)
  const pre = preCheck(question, facts.student.nim, lang)
  if (pre) return pre
  if (ctx.provider.offReason)
    return { kind: 'tidak_tersedia', answer: t.off, sources: [], draft: null, origin: 'templat', note: ctx.provider.offReason }

  const p = new Pseudonymiser({
    names: [facts.student.name],
    nims: [facts.student.nim],
    emails: facts.student.email ? [facts.student.email] : [],
    wallets: facts.student.wallet ? [facts.student.wallet] : [],
  })
  const links = new Links()
  const lines = factLines(facts, p, links, lang)
  const corpus = RULES_BY_LANG[lang]
  const rules = corpus.map(r => ({ ...r, link: r.source.url ? links.add(r.source.url) : null }))
  const factText = lines.map(l => `[${l.id}] ${l.text}`).join('\n')
  const ruleText = rules
    .map(r => `[${r.id}] ${r.title}: ${r.text} (${t.source}: ${r.source.name}${r.link ? `, ${r.link}` : ''})`)
    .join('\n')
  const prompt = t.prompt(factText, ruleText, p.mask(question))

  const ids = new Set([...lines.map(l => l.id), ...rules.map(r => r.id)])
  const courses = new Set(facts.grades.map(g => g.courseCode.toUpperCase()))
  const allowed = allowedNumbers(factText, ruleText)
  const known = new Set([...p.tokens(), ...links.tokens(), '[NIK]'])
  const check = (a: ModelAnswer): string[] => {
    const text = [a.jawaban, a.draf?.judul ?? '', a.draf?.isi ?? ''].join('\n')
    const problems: string[] = []
    const badIds = a.sumber.filter(s => !ids.has(s))
    if (badIds.length) problems.push(`sumber tidak dikenal: ${badIds.join(', ')}`)
    if (a.jenis !== 'di_luar_cakupan' && a.sumber.length === 0) problems.push('jawaban tanpa sumber')
    if (a.jenis === 'draf' && !a.draf) problems.push('draf kosong')
    if (a.draf?.tujuan === 'keberatan_nilai' && a.draf.mataKuliah && !courses.has(a.draf.mataKuliah.toUpperCase()))
      problems.push('draf keberatan untuk mata kuliah yang bukan milik mahasiswa ini')
    const nums = unknownNumbers(text, allowed)
    if (nums.length) problems.push(`angka tidak ada di data: ${nums.slice(0, 3).join(', ')}`)
    const urls = foreignLinks(text, [])
    if (urls.length) problems.push(`tautan di luar daftar: ${urls[0]}`)
    const tokens = unknownTokens(text, known)
    if (tokens.length) problems.push(`penanda tidak dikenal: ${tokens.join(', ')}`)
    const ids2 = rawIdentifiers(text)
    if (ids2.length) problems.push(`memuat data identitas mentah (${ids2[0]})`)
    const claims = [...actionClaims(text), ...(CLAIMS_EN.exec(text)?.slice(0, 1) ?? [])]
    if (claims.length) problems.push(`mengaku melakukan aksi: "${claims[0]}"`)
    if (wrongLanguage(text, lang)) problems.push(t.wrongLanguage)
    return problems
  }

  const r = await guardedCall<ModelAnswer>(ctx, { system: t.system, prompt, schema: ANSWER_SCHEMA, maxTokens: 3000 }, check)
  if (!r.ok)
    return {
      kind: 'tidak_tersedia',
      answer: t.failed(t.failure[r.reason]),
      sources: [],
      draft: null,
      origin: 'templat',
      note: r.detail,
    }
  const a = r.value
  const show = (s: string) => links.resolve(p.reveal(s))
  const byId = new Map<string, { label: string; url: string | null }>([
    ...lines.map(l => [l.id, { label: l.label, url: l.url }] as const),
    ...corpus.map(x => [x.id, { label: `${x.title} (${x.source.name})`, url: x.source.url }] as const),
  ])
  return {
    kind: a.jenis,
    answer: show(a.jawaban),
    sources: [...new Set(a.sumber)].map(id => ({ id, ...(byId.get(id) as { label: string; url: string | null }) })),
    draft: a.draf
      ? { target: a.draf.tujuan, title: show(a.draf.judul), body: show(a.draf.isi), course: a.draf.mataKuliah, semester: a.draf.semester }
      : null,
    origin: 'ai',
    note: null,
  }
}
