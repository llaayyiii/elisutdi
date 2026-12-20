// What an employer may ask to have explained about a verification result, and the explanation nobody has to trust.
// The verifier decides everything in the browser; for the optional "Jelaskan hasil ini / Explain this result" it sends
// only these structured outcomes to services/ai-assistant: the kind of proof, its outcome, which checks passed or
// failed, a few dates and the issuing institution's name. Never a name, NIM, grade, the package or a salt.
// Both the AI service (to fence and validate) and the verifier (to build the facts and to fall back) use this file.
// Pure and browser-safe.

export const EXPLAIN_KINDS = ['ijazah', 'nilai', 'ktm', 'kwitansi', 'dokumen'] as const
export type ExplainKind = (typeof EXPLAIN_KINDS)[number]
export const EXPLAIN_LANGS = ['id', 'en'] as const
export type ExplainLang = (typeof EXPLAIN_LANGS)[number]
export const EXPLAIN_MARKS = ['ok', 'warn', 'fail', 'pending'] as const
export type ExplainMark = (typeof EXPLAIN_MARKS)[number]
export const EXPLAIN_DATES = ['issuedAt', 'validUntil', 'recordedAt', 'paidAt', 'bookedAt', 'revokedAt'] as const
export type ExplainDate = (typeof EXPLAIN_DATES)[number]

/** Everything that leaves the browser for an explanation. */
export type ExplainFacts = {
  kind: ExplainKind
  outcome: string
  checks: { id: string; status: ExplainMark }[]
  /** YYYY-MM-DD */
  dates: Partial<Record<ExplainDate, string>>
  /** the issuing institution as the verifier's config.json names it ("Kampus Simulasi A · S1 Informatika") */
  issuer: string | null
}

type Words = { id: string; en: string }
type Tone = 'ok' | 'warn' | 'fail'

/** Per kind: the noun, each outcome (with its tone), and what each check verifies (neutral, no digits, no full stops). */
const KINDS: Record<ExplainKind, { noun: Words; outcomes: Record<string, Words & { tone: Tone }>; checks: Record<string, Words> }> = {
  ijazah: {
    noun: { id: 'Ijazah digital ini', en: 'This digital diploma' },
    outcomes: {
      valid: { id: 'asli dan berlaku', en: 'is genuine and valid', tone: 'ok' },
      provisional: {
        id: 'terverifikasi di jaringan ELISE tetapi masih menunggu anchor ke jaringan publik',
        en: 'is verified on the ELISE network but still awaiting its anchor on the public chain',
        tone: 'warn',
      },
      revoked: { id: 'telah dicabut oleh kampus penerbit', en: 'has been revoked by the issuing campus', tone: 'fail' },
      notFound: { id: 'tidak ditemukan di jaringan ELISE', en: 'was not found on the ELISE network', tone: 'fail' },
      invalid: { id: 'tidak lolos pemeriksaan', en: 'did not pass verification', tone: 'fail' },
    },
    checks: {
      found: { id: 'ijazah tercatat di jaringan ELISE', en: 'the diploma is recorded on the ELISE network' },
      issuer: { id: 'tanda tangan cocok dengan kunci kampus penerbit', en: 'the signature matches the issuing campus key' },
      issuerCurrent: { id: 'kunci penerbit masih kunci aktif kampus', en: "the issuing key is still the campus's active key" },
      credentialHash: {
        id: 'isi ijazah sama persis dengan yang dicatat saat terbit',
        en: 'the diploma content is exactly what was recorded at issuance',
      },
      notRevoked: { id: 'ijazah tidak dicabut', en: 'the diploma has not been revoked' },
      graduation: {
        id: 'kelulusan sesuai laporan yang diperiksa kampus dan PDDikti',
        en: 'the graduation matches the report checked by the campus and PDDikti',
      },
      gpa: { id: 'IPK sama dengan catatan yudisium', en: 'the GPA matches the graduation record' },
      sources: { id: 'semua semester asal nilai terverifikasi', en: 'every semester the grades come from was verified' },
      sourcesCurrent: {
        id: 'laporan semester asal belum direvisi sejak ijazah terbit',
        en: 'those semester reports have not been revised since issuance',
      },
      disclosures: { id: 'nilai mata kuliah yang dibuka pemegang cocok', en: 'the course grades the holder revealed match' },
      holder: { id: 'ijazah dipegang dompet digital lulusan yang menerimanya', en: "the diploma is held by the graduate's own wallet" },
      anchored: { id: 'cocok dengan salinan catatan di jaringan publik', en: 'it matches the copy anchored on the public chain' },
      sealed: {
        id: 'ditandatangani validator konsorsium, menunggu anchor ke jaringan publik',
        en: 'it is signed by the consortium validators, awaiting the public anchor',
      },
    },
  },
  nilai: {
    noun: { id: 'Bukti nilai ini', en: 'This grade proof' },
    outcomes: {
      valid: { id: 'sesuai laporan yang terverifikasi', en: 'matches the verified report', tone: 'ok' },
      provisional: {
        id: 'sesuai laporan yang terverifikasi di jaringan ELISE tetapi masih menunggu anchor ke jaringan publik',
        en: 'matches the verified report on the ELISE network but is still awaiting its anchor on the public chain',
        tone: 'warn',
      },
      invalid: {
        id: 'bertentangan dengan salinan catatan di jaringan publik',
        en: 'contradicts the copy anchored on the public chain',
        tone: 'fail',
      },
      revised: {
        id: 'sudah direvisi sehingga versi ini tidak berlaku lagi',
        en: 'has been revised, so this version is no longer current',
        tone: 'fail',
      },
      reported: { id: 'belum terverifikasi PDDikti', en: 'has not been verified by PDDikti', tone: 'fail' },
      unknown: { id: 'tidak terbukti', en: 'could not be proven', tone: 'fail' },
    },
    checks: {
      agreed: {
        id: 'nilai ada di laporan yang diperiksa kampus dan PDDikti',
        en: 'the grade is in the report checked by the campus and PDDikti',
      },
      current: { id: 'laporan itu versi yang berlaku sekarang', en: 'that report is the current version' },
      contract: { id: 'jaringan ELISE menghitung ulang bukti nilai', en: 'the ELISE network recomputed the grade proof' },
      semester: { id: 'status laporan semester', en: 'the semester report status' },
      anchored: { id: 'cocok dengan salinan catatan di jaringan publik', en: 'it matches the copy anchored on the public chain' },
      sealed: {
        id: 'ditandatangani validator konsorsium, menunggu anchor ke jaringan publik',
        en: 'it is signed by the consortium validators, awaiting the public anchor',
      },
    },
  },
  ktm: {
    noun: { id: 'KTM digital ini', en: 'This digital student card' },
    outcomes: {
      aktif: { id: 'asli dan aktif', en: 'is genuine and active', tone: 'ok' },
      provisional: {
        id: 'aktif menurut jaringan ELISE tetapi masih menunggu anchor ke jaringan publik',
        en: 'is active on the ELISE network but still awaiting its anchor on the public chain',
        tone: 'warn',
      },
      kedaluwarsa: { id: 'asli tetapi sudah kedaluwarsa', en: 'is genuine but has expired', tone: 'fail' },
      dicabut: { id: 'telah dicabut oleh kampus (DICABUT)', en: 'has been revoked by the campus', tone: 'fail' },
      digantikan: { id: 'sudah digantikan kartu yang lebih baru', en: 'has been replaced by a newer card', tone: 'fail' },
      palsu: {
        id: 'tidak cocok dengan kartu yang diterbitkan kampus (PALSU)',
        en: 'does not match the card the campus issued (forged)',
        tone: 'fail',
      },
      'tidak-ditemukan': { id: 'tidak tercatat di jaringan ELISE', en: 'is not recorded on the ELISE network', tone: 'fail' },
    },
    checks: {
      found: { id: 'KTM tercatat di jaringan ELISE', en: 'the card is recorded on the ELISE network' },
      integrity: { id: 'isi kartu sama dengan yang dicatat kampus', en: 'the card content matches what the campus recorded' },
      issuer: { id: 'tanda tangan cocok dengan kunci kampus penerbit', en: 'the signature matches the issuing campus key' },
      issuerCurrent: { id: 'kunci penerbit masih kunci aktif kampus', en: "the issuing key is still the campus's active key" },
      state: { id: 'status kartu masih aktif', en: 'the card status is still active' },
      enrolment: { id: 'kartu didasarkan pada laporan semester yang terverifikasi', en: 'the card is based on a verified semester report' },
      holder: { id: 'kartu dipegang dompet digital mahasiswa yang terdaftar', en: "the card is held by the student's registered wallet" },
      anchored: { id: 'cocok dengan salinan catatan di jaringan publik', en: 'it matches the copy anchored on the public chain' },
      sealed: {
        id: 'ditandatangani validator konsorsium, menunggu anchor ke jaringan publik',
        en: 'it is signed by the consortium validators, awaiting the public anchor',
      },
    },
  },
  kwitansi: {
    noun: { id: 'Kwitansi ini', en: 'This receipt' },
    outcomes: {
      valid: { id: 'tercatat lengkap oleh bank dan kampus', en: 'is fully recorded by the bank and the campus', tone: 'ok' },
      provisional: {
        id: 'tercatat lengkap di jaringan ELISE tetapi masih menunggu anchor ke jaringan publik',
        en: 'is fully recorded on the ELISE network but still awaiting its anchor on the public chain',
        tone: 'warn',
      },
      invalid: {
        id: 'bertentangan dengan salinan catatan di jaringan publik',
        en: 'contradicts the copy anchored on the public chain',
        tone: 'fail',
      },
      unbooked: {
        id: 'dibayar ke bank tetapi belum dibukukan kampus',
        en: 'was paid to the bank but not booked by the campus',
        tone: 'warn',
      },
      pending: { id: 'asli dan menunggu konfirmasi penerima', en: "is genuine and awaiting the recipient's confirmation", tone: 'warn' },
      disputed: {
        id: 'asli tetapi penerima mengonfirmasi jumlah yang berbeda',
        en: 'is genuine but the recipient confirmed a different amount',
        tone: 'warn',
      },
      unknown: { id: 'tidak terbukti', en: 'could not be proven', tone: 'fail' },
    },
    checks: {
      bank: { id: 'bank mitra mencatat pembayaran', en: 'the partner bank recorded the payment' },
      campus: { id: 'kampus membukukan pembayaran', en: 'the campus booked the payment' },
      feeType: { id: 'jenis biaya sesuai catatan', en: 'the fee type matches the record' },
      refund: { id: 'status pengembalian dana', en: 'the refund status' },
      fund: { id: 'dana beasiswa tercatat', en: 'the scholarship fund is recorded' },
      amount: { id: 'jumlah sesuai komitmen yang tercatat', en: 'the amount matches the recorded commitment' },
      received: { id: 'penerima mengonfirmasi jumlah yang diterima', en: 'the recipient confirmed the amount received' },
      anchored: { id: 'cocok dengan salinan catatan di jaringan publik', en: 'it matches the copy anchored on the public chain' },
      sealed: {
        id: 'ditandatangani validator konsorsium, menunggu anchor ke jaringan publik',
        en: 'it is signed by the consortium validators, awaiting the public anchor',
      },
    },
  },
  dokumen: {
    noun: { id: 'Berkas ini', en: 'This file' },
    outcomes: {
      valid: { id: 'tercatat dan berlaku', en: 'is recorded and valid', tone: 'ok' },
      provisional: {
        id: 'tercatat di jaringan ELISE tetapi masih menunggu anchor ke jaringan publik',
        en: 'is recorded on the ELISE network but still awaiting its anchor on the public chain',
        tone: 'warn',
      },
      invalid: {
        id: 'bertentangan dengan salinan catatan di jaringan publik',
        en: 'contradicts the copy anchored on the public chain',
        tone: 'fail',
      },
      revoked: { id: 'pernah tercatat tetapi sudah dicabut', en: 'was recorded but has been revoked', tone: 'fail' },
      notFound: { id: 'tidak tercatat di jaringan ELISE', en: 'is not recorded on the ELISE network', tone: 'fail' },
    },
    checks: {
      recorded: { id: 'berkas tercatat di jaringan ELISE', en: 'the file is recorded on the ELISE network' },
      notRevoked: { id: 'catatan berkas tidak dicabut', en: 'the record has not been revoked' },
      singleIssuer: { id: 'hanya satu prodi yang mencatat berkas ini', en: 'only one programme recorded this file' },
      anchored: { id: 'cocok dengan salinan catatan di jaringan publik', en: 'it matches the copy anchored on the public chain' },
      sealed: {
        id: 'ditandatangani validator konsorsium, menunggu anchor ke jaringan publik',
        en: 'it is signed by the consortium validators, awaiting the public anchor',
      },
    },
  },
}

const DATE_WORDS: Record<ExplainDate, Words> = {
  issuedAt: { id: 'terbit', en: 'issued' },
  validUntil: { id: 'berlaku sampai', en: 'valid until' },
  recordedAt: { id: 'dicatat', en: 'recorded' },
  paidAt: { id: 'dibayar', en: 'paid' },
  bookedAt: { id: 'dibukukan', en: 'booked' },
  revokedAt: { id: 'dicabut', en: 'revoked' },
}

const MARK_WORDS: Record<ExplainMark, Words> = {
  ok: { id: 'lolos', en: 'passed' },
  warn: { id: 'perlu diperhatikan', en: 'needs attention' },
  fail: { id: 'gagal', en: 'failed' },
  pending: { id: 'belum selesai diperiksa', en: 'still being checked' },
}

const ACTION: Record<Tone, Words> = {
  ok: {
    id: 'Saran untuk HR: hasil ini bisa dipakai sebagai bukti; simpan tautan verifikasinya dan periksa lagi bila keputusan diambil jauh hari kemudian.',
    en: 'For HR: you can rely on this result as evidence; keep the verification link and check again if the decision is made much later.',
  },
  warn: {
    id: 'Saran untuk HR: terima dengan catatan dan tanyakan hal yang ditandai kepada pemegang atau lembaga penerbit sebelum memutuskan.',
    en: 'For HR: accept it with care and ask the holder or the issuing institution about the flagged points before deciding.',
  },
  fail: {
    id: 'Saran untuk HR: jangan jadikan ini bukti; minta pemegang mengirim tautan baru atau hubungi lembaga penerbit secara langsung.',
    en: 'For HR: do not treat this as evidence; ask the holder for a new link or contact the issuing institution directly.',
  },
}

const ISSUER_RE = /^[\p{L}\p{M}0-9 .,'()&/·-]{2,120}$/u

/**
 * Checks what a browser sent. Returns the facts, or an Indonesian message naming the first problem. Anything not in the
 * shape (an extra key, a check id the kind does not have, a free-text field) is refused, so nothing else can ride along.
 */
export function parseExplainFacts(raw: unknown): ExplainFacts | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'fakta harus objek'
  const r = raw as Record<string, unknown>
  const extra = Object.keys(r).filter(k => !['kind', 'outcome', 'checks', 'dates', 'issuer'].includes(k))
  if (extra.length) return `field tidak dikenal: ${extra.slice(0, 3).join(', ')}`
  if (!(EXPLAIN_KINDS as readonly unknown[]).includes(r.kind)) return 'jenis bukti tidak dikenal'
  const kind = r.kind as ExplainKind
  const spec = KINDS[kind]
  if (typeof r.outcome !== 'string' || !Object.hasOwn(spec.outcomes, r.outcome)) return 'hasil tidak dikenal untuk jenis bukti ini'
  if (!Array.isArray(r.checks) || r.checks.length > 16) return 'checks harus daftar (paling banyak 16)'
  const checks: ExplainFacts['checks'] = []
  for (const c of r.checks) {
    const x = (c ?? {}) as Record<string, unknown>
    if (typeof c !== 'object' || Object.keys(x).some(k => k !== 'id' && k !== 'status')) return 'pemeriksaan harus {id, status}'
    if (typeof x.id !== 'string' || !Object.hasOwn(spec.checks, x.id)) return `pemeriksaan tidak dikenal: ${String(x.id).slice(0, 20)}`
    if (!(EXPLAIN_MARKS as readonly unknown[]).includes(x.status)) return 'status pemeriksaan tidak dikenal'
    if (checks.some(y => y.id === x.id)) return 'pemeriksaan ganda'
    checks.push({ id: x.id, status: x.status as ExplainMark })
  }
  const dates: ExplainFacts['dates'] = {}
  if (r.dates !== undefined) {
    if (!r.dates || typeof r.dates !== 'object' || Array.isArray(r.dates)) return 'dates harus objek'
    for (const [k, v] of Object.entries(r.dates as Record<string, unknown>)) {
      if (!(EXPLAIN_DATES as readonly string[]).includes(k)) return `tanggal tidak dikenal: ${k.slice(0, 20)}`
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) return 'tanggal harus YYYY-MM-DD'
      dates[k as ExplainDate] = v
    }
  }
  let issuer: string | null = null
  if (r.issuer !== undefined && r.issuer !== null) {
    if (typeof r.issuer !== 'string') return 'penerbit harus teks'
    const t = r.issuer.trim()
    // an institution's name: letters and a few separators; no run of digits that could be a NIM, no link, no e-mail
    if (!ISSUER_RE.test(t) || /\d{5,}/.test(t) || /0x[0-9a-f]/i.test(t)) return 'nama penerbit tidak valid'
    issuer = t
  }
  return { kind, outcome: r.outcome, checks, dates, issuer }
}

/** The overall tone from the outcome and the checks (never from anything the caller claims). */
export function explainTone(f: ExplainFacts): Tone {
  const base = KINDS[f.kind].outcomes[f.outcome]?.tone ?? 'fail'
  if (base !== 'ok') return base
  return f.checks.some(c => c.status === 'fail') ? 'fail' : f.checks.some(c => c.status !== 'ok') ? 'warn' : 'ok'
}

export const outcomeWords = (f: ExplainFacts, lang: ExplainLang) => KINDS[f.kind].outcomes[f.outcome]?.[lang] ?? f.outcome
export const checkWords = (f: Pick<ExplainFacts, 'kind'>, id: string, lang: ExplainLang) => KINDS[f.kind].checks[id]?.[lang] ?? id
export const markWords = (m: ExplainMark, lang: ExplainLang) => MARK_WORDS[m][lang]
export const dateWords = (d: ExplainDate, lang: ExplainLang) => DATE_WORDS[d][lang]
export const actionWords = (f: ExplainFacts, lang: ExplainLang) => ACTION[explainTone(f)][lang]

/** The facts as numbered lines, for the model: [F1] … with the meaning of each check, in the chosen language. */
export function explainFactLines(f: ExplainFacts, lang: ExplainLang): string[] {
  const spec = KINDS[f.kind]
  const lines = [
    `[F1] ${lang === 'id' ? 'jenis bukti' : 'kind of proof'}: ${spec.noun[lang]}`,
    `[F2] ${lang === 'id' ? 'hasil' : 'outcome'}: ${outcomeWords(f, lang)}`,
    `[F3] ${lang === 'id' ? 'nada keseluruhan' : 'overall tone'}: ${explainTone(f)}`,
  ]
  if (f.issuer) lines.push(`[F4] ${lang === 'id' ? 'lembaga penerbit' : 'issuing institution'}: ${f.issuer}`)
  f.checks.forEach((c, i) => {
    lines.push(`[C${i + 1}] ${checkWords(f, c.id, lang)}: ${markWords(c.status, lang)}`)
  })
  Object.entries(f.dates).forEach(([k, v], i) => {
    lines.push(`[T${i + 1}] ${dateWords(k as ExplainDate, lang)}: ${v}`)
  })
  return lines
}

const list = (xs: string[], lang: ExplainLang) => {
  const and = lang === 'id' ? 'dan' : 'and'
  if (xs.length <= 1) return xs.join('')
  return `${xs.slice(0, -1).join(', ')} ${and} ${xs.at(-1)}`
}

/** The explanation without a model: 3–5 fixed sentences from the facts, in the chosen language. */
export function templateExplanation(f: ExplainFacts, lang: ExplainLang): string {
  const spec = KINDS[f.kind]
  const issuer = f.issuer ? (lang === 'id' ? ` (penerbit: ${f.issuer})` : ` (issuer: ${f.issuer})`) : ''
  const words = (status: ExplainMark) => f.checks.filter(c => c.status === status).map(c => checkWords(f, c.id, lang))
  const passed = words('ok')
  const failed = words('fail')
  const flagged = [...words('warn'), ...words('pending')]
  const sentences = [`${spec.noun[lang]} ${outcomeWords(f, lang)}${issuer}.`]
  sentences.push(
    passed.length
      ? `${lang === 'id' ? 'Yang lolos' : 'Passed'}: ${passed.length > 5 ? `${passed.slice(0, 5).join(', ')}, ${lang === 'id' ? 'serta pemeriksaan lain' : 'and other checks'}` : list(passed, lang)}.`
      : lang === 'id'
        ? 'Tidak ada pemeriksaan yang lolos.'
        : 'No check passed.',
  )
  const problems = [
    failed.length ? `${lang === 'id' ? 'yang gagal' : 'failed'}: ${list(failed, lang)}` : null,
    flagged.length ? `${lang === 'id' ? 'perlu diperhatikan' : 'needs attention'}: ${list(flagged, lang)}` : null,
  ].filter(Boolean) as string[]
  sentences.push(
    problems.length
      ? `${problems.join('; ').replace(/^./, c => c.toUpperCase())}.`
      : lang === 'id'
        ? 'Tidak ada pemeriksaan yang gagal atau perlu diperhatikan.'
        : 'No check failed or needs attention.',
  )
  const dates = Object.entries(f.dates).map(([k, v]) => `${dateWords(k as ExplainDate, lang)} ${v}`)
  if (dates.length) sentences.push(`${lang === 'id' ? 'Tanggal tercatat' : 'Recorded dates'}: ${dates.join('; ')}.`)
  sentences.push(actionWords(f, lang))
  return sentences.join(' ')
}
