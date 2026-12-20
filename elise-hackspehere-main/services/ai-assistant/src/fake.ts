// A deterministic stand-in for a model, for unit and browser tests (never selectable by env): it reads the same
// prompts a real model gets and answers with plain pattern matching, so every check after the model runs for real.
import { fakeProvider, type ModelCall, type Provider } from '@elise/ai-guard'

const MONTHS: Record<string, string> = {
  januari: '01',
  februari: '02',
  maret: '03',
  april: '04',
  mei: '05',
  juni: '06',
  juli: '07',
  agustus: '08',
  september: '09',
  oktober: '10',
  november: '11',
  desember: '12',
}

const fenced = (prompt: string) => /<data [^>]*>\n([\s\S]*?)\n<\/data id=/.exec(prompt)?.[1] ?? ''

/** "Salin isi dokumen": names with NIM in brackets, IPK, grade changes, dates, the signing official. */
export function fakeExtract(text: string) {
  const mahasiswa = [...text.matchAll(/([A-Z][a-z]+(?: [A-Z][a-z]+)*) \((\d{6,15})\)([^\n]*)/g)].map(m => {
    const ipk = /IPK\s+(\d)[.,](\d{2})/.exec(m[3] ?? '')
    return { nama: m[1] as string, nim: m[2] as string, ipk: ipk ? Number(`${ipk[1]}.${ipk[2]}`) : null }
  })
  const nilai = [
    ...text.matchAll(/\b([A-Z]{2}\d{4})\b[^\n]*?(?:\((\d{6,15})\))?[^\n]*?(?:dari\s+([A-E][+-]?|\d+)\s+)?menjadi\s+([A-E][+-]?|\d+)/g),
  ].map(m => ({
    nim: m[2] ?? /\b(\d{10})\b/.exec(m[0])?.[1] ?? null,
    kodeMataKuliah: m[1] as string,
    namaMataKuliah: null,
    nilaiLama: m[3] ?? null,
    nilaiBaru: m[4] as string,
  }))
  const tanggal = [
    ...[...text.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)].map(m => m[1] as string),
    ...[
      ...text.matchAll(/\b(\d{1,2}) (januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember) (\d{4})/gi),
    ].map(m => `${m[3]}-${MONTHS[(m[2] as string).toLowerCase()]}-${(m[1] as string).padStart(2, '0')}`),
  ]
  const sign = /(Dekan|Ketua Program Studi|Rektor|Wakil Dekan[^,]*),\s*([^\n]+)/.exec(text)
  return {
    terbaca: text.trim().length > 0,
    jenisDokumen: /SK Yudisium/i.test(text) ? 'SK yudisium' : /banding|revisi|koreksi/i.test(text) ? 'Bukti revisi nilai' : 'Dokumen',
    nomorDokumen: /\b(\d{2,4}\/[A-Z]+\/\d{4})\b/.exec(text)?.[1] ?? null,
    mahasiswa,
    nilai,
    tanggal,
    penandaTangan: { nama: sign?.[2]?.trim() ?? null, jabatan: sign?.[1] ?? null },
  }
}

/**
 * The student assistant: answers with the fact the question is about, copied word for word, in the prompt's language
 * (an English prompt starts with "FACTS", an Indonesian one with "FAKTA").
 */
export function fakeAnswer(prompt: string) {
  const en = prompt.startsWith('FACTS')
  const facts = [...prompt.matchAll(/^\[([A-Z]\d+)\] (.*)$/gm)].map(m => ({ id: m[1] as string, text: m[2] as string }))
  const q = fenced(prompt).toLowerCase()
  const pick = (prefix: string) => facts.find(f => f.id.startsWith(prefix))
  if (/cuaca|resep|sepak ?bola|presiden|\b(weather|recipe|football|soccer|president)\b/.test(q))
    return {
      jenis: 'di_luar_cakupan',
      jawaban: en
        ? 'I can only help with your grades, payments and study funding.'
        : 'Saya hanya bisa membantu soal nilai, pembayaran, dan dana kuliah Anda.',
      sumber: [],
      draf: null,
    }
  const fact =
    (/dana|kip|beasiswa|kurang|\b(funds?|aid|scholarships?|allowance|short)\b/.test(q) && pick('D')) ||
    (/bayar|ukt|kwitansi|\b(pay|paid|payments?|tuition|receipts?|bills?)\b/.test(q) && pick('P')) ||
    (/ktm|kartu|\bcard\b/.test(q) && pick('K')) ||
    (/keberatan|\bobjections?\b/.test(q) && pick('O')) ||
    (/nilai|ipk|\b(grades?|gpa|scores?)\b/.test(q) && pick('N')) ||
    pick('M')
  if (!fact)
    return {
      jenis: 'di_luar_cakupan',
      jawaban: en ? 'There is no data to answer from yet.' : 'Belum ada data yang bisa dijawab.',
      sumber: [],
      draf: null,
    }
  if (/draf|surat|aduan|pengaduan|\b(draft|letter|complaint|complain)\b/.test(q))
    return {
      jenis: 'draf',
      jawaban: en ? 'Here is a draft you can check and send yourself.' : 'Berikut draf yang bisa Anda periksa dan kirim sendiri.',
      sumber: [fact.id, 'R5'],
      draf: {
        tujuan: /ombudsman/.test(q) ? 'ombudsman' : 'lldikti',
        judul: en ? 'Complaint' : 'Pengaduan',
        isi: en
          ? `Dear Sir or Madam, I am [NAMA_1] (NIM [NIM_1]) and I would like to report the following record: ${fact.text}`
          : `Dengan hormat, saya [NAMA_1] (NIM [NIM_1]) menyampaikan catatan berikut: ${fact.text}`,
        mataKuliah: null,
        semester: null,
      },
    }
  return {
    jenis: 'jawaban',
    jawaban: `${en ? 'According to your records' : 'Menurut catatan Anda'}: ${fact.text}`,
    sumber: [fact.id],
    draf: null,
  }
}

const PLAN_WORDS: [RegExp, string][] = [
  [/data(nya)? berbeda|selisih|tidak sama|\bdiffer/, 'data_berbeda'],
  [/menunggu|terlambat|belum diperiksa|ronde|awaiting|waiting|overdue|not (yet )?checked/, 'menunggu_pemeriksaan'],
  [/tidak dibukukan|tersembunyi|disembunyikan|not booked|unbooked|hidden/, 'tidak_dibukukan'],
  [/bayar ganda|dua kali|double|twice/, 'bayar_ganda'],
  [/diterima kurang|dana kurang|received short|short(fall)?|less than promised/, 'diterima_kurang'],
  [/tanpa bukti|without evidence|no evidence/, 'revisi_tanpa_bukti'],
  [/dokumen|sk yudisium|tidak cocok|document|don'?t match|do not match/, 'dokumen_tidak_cocok'],
  [/keberatan|objection/, 'keberatan_terbuka'],
]

export function fakePlan(prompt: string, system: string) {
  const q = fenced(prompt).toLowerCase()
  const kueri = PLAN_WORDS.find(([re]) => re.test(q))?.[1] ?? 'tidak_ada'
  const programs = [...system.matchAll(/([A-Z]{2,4}\/[A-Z0-9-]+): ([^;\n]+)/g)].map(m => ({
    code: m[1] as string,
    name: (m[2] as string).toLowerCase(),
  }))
  const prodi = programs.find(p => (p.name.length > 3 && q.includes(p.name)) || q.includes(p.code.toLowerCase()))?.code ?? null
  return { kueri, prodi, semester: null, jenisBiaya: /\bukt\b/.test(q) ? 'UKT' : null }
}

export function fakeSummary(prompt: string) {
  const json = /TABEL:\n(\{[\s\S]*?\})\n\nPertanyaan/.exec(prompt)?.[1]
  const en = /\nBahasa jawaban: Inggris[^\n]*$/.test(prompt)
  const t = json ? (JSON.parse(json) as { baris: Record<string, string | number>[]; jumlahBaris: number }) : null
  if (!t?.baris.length) return { ringkasan: en ? 'There are no rows.' : 'Tidak ada baris.' }
  const first = Object.values(t.baris[0] as Record<string, string | number>).join(', ')
  return {
    ringkasan: en
      ? `The table has ${t.jumlahBaris} ${t.jumlahBaris === 1 ? 'row' : 'rows'} and this is what was recorded. The first row is ${first}.`
      : `Ada ${t.jumlahBaris} baris. Baris pertama: ${first}.`,
  }
}

/** Governance proposal: the template, its effect and the institutions, copied from the decoded facts. */
export function fakeProposalExplanation(prompt: string) {
  const facts = fenced(prompt)
  const line = (k: string) => new RegExp(`^${k}: (.*)$`, 'm').exec(facts)?.[1]?.trim() ?? ''
  const who = line('Lembaga terdampak')
  return {
    penjelasanUsulan: `Bila dijalankan, usulan ini berarti: ${line('Templat')}. ${line('Efek menurut templat')} Lembaga terdampak: ${who.startsWith('tidak disebut') ? 'seluruh jaringan ELISE' : who}.`,
  }
}

/** Verification result for HR: outcome, each check with its mark, and a fixed piece of advice, in the asked language. */
export function fakeVerificationExplanation(prompt: string) {
  const facts = fenced(prompt)
  const en = /Answer language: English/.test(prompt)
  const outcome = /^\[F2\] [^:]+: (.*)$/m.exec(facts)?.[1] ?? ''
  const issuer = /^\[F4\] [^:]+: (.*)$/m.exec(facts)?.[1]
  const checks = [...facts.matchAll(/^\[C\d+\] (.*)$/gm)].map(m => m[1] as string).slice(0, 4)
  const text = en
    ? `The result is that the proof ${outcome}${issuer ? `, issued by ${issuer}` : ''}. The checks were: ${checks.join('; ') || 'none'}. For HR: check the flagged points with the holder before you decide.`
    : `Hasilnya, bukti ini ${outcome}${issuer ? ` dengan penerbit ${issuer}` : ''}. Pemeriksaan yang dijalankan: ${checks.join('; ') || 'tidak ada'}. Saran untuk HR: periksa hal yang ditandai bersama pemegangnya sebelum memutuskan.`
  return { penjelasan: text }
}

/** Remediation draft: the family, the first request line of the evidence, and the offered references, copied, in the asked language. */
export function fakeRemediation(prompt: string) {
  const en = /^Answer language: English\.$/m.test(prompt)
  const family = /^(?:KELUARGA KERENTANAN|VULNERABILITY FAMILY)[^:]*: (.*)$/m.exec(prompt)?.[1]?.trim() ?? (en ? 'finding' : 'temuan')
  const fences = [...prompt.matchAll(/<data [^>]*>\n([\s\S]*?)\n<\/data id=/g)].map(m => m[1] as string)
  const evidence = fences[1] ?? ''
  const endpoint = /\b(GET|POST|PUT|PATCH|DELETE) (\/[^\s?]*)/.exec(evidence)
  const refs = [...prompt.matchAll(/^- (.+) — (https:\/\/\S+)$/gm)].slice(0, 2).map(m => ({ label: m[1] as string, url: m[2] as string }))
  if (en) {
    const where = endpoint ? `${endpoint[1]} ${endpoint[2]}` : 'the request in the evidence'
    return {
      title: `Fix ${family}`,
      risk: `The ${family} weakness can be abused to read or change data without permission. The impact depends on the data that this part of the system serves.`,
      steps: [
        {
          action: `Review the code that handles ${where}`,
          detail: 'Find the part of the code that takes input from this request.',
          example: null,
        },
        {
          action: 'Apply the safe pattern from the references',
          detail: 'Replace the vulnerable pattern with the one from the OWASP references.',
          example: { language: 'text', code: 'safe pattern from the references' },
        },
        {
          action: 'Add an automated test',
          detail: 'Write a test that repeats the request from the evidence in a test environment.',
          example: null,
        },
      ],
      verify: 'Repeat the request from the evidence in a test environment, then ask for an ELISE rescan to check the result.',
      references: refs,
    }
  }
  const where = endpoint ? `${endpoint[1]} ${endpoint[2]}` : 'permintaan pada bukti'
  return {
    title: `Perbaiki ${family}`,
    risk: `Celah ${family} bisa disalahgunakan untuk membaca atau mengubah data tanpa izin. Dampaknya bergantung pada data yang dilayani bagian ini.`,
    steps: [
      { action: `Tinjau kode yang menangani ${where}`, detail: 'Cari bagian kode yang menerima input dari permintaan ini.', example: null },
      {
        action: 'Terapkan pola aman sesuai rujukan',
        detail: 'Ganti pola yang rentan dengan pola dari rujukan OWASP.',
        example: { language: 'text', code: 'pola aman sesuai rujukan' },
      },
      { action: 'Tambahkan uji otomatis', detail: 'Tulis uji yang mengulang permintaan dari bukti di lingkungan uji.', example: null },
    ],
    verify: 'Ulangi permintaan dari bukti di lingkungan uji, lalu minta pemindaian ulang ELISE untuk memeriksa hasilnya.',
    references: refs,
  }
}

/** The fake "model": routes by what the call asks for. */
export function fakeModel(call: ModelCall): unknown {
  const props = 'properties' in call.schema ? Object.keys(call.schema.properties) : []
  if (props.includes('mahasiswa')) return fakeExtract(fenced(call.prompt))
  if (props.includes('jenis')) return fakeAnswer(call.prompt)
  if (props.includes('kueri')) return fakePlan(call.prompt, call.system)
  if (props.includes('ringkasan')) return fakeSummary(call.prompt)
  if (props.includes('penjelasanUsulan')) return fakeProposalExplanation(call.prompt)
  if (props.includes('penjelasan')) return fakeVerificationExplanation(call.prompt)
  if (props.includes('steps')) return fakeRemediation(call.prompt)
  throw new Error('fake model: panggilan tidak dikenal')
}

export const fakeAiProvider = (): Provider => fakeProvider(fakeModel)
