// The small rulebook the student assistant may cite besides the student's own records. Each rule is written in plain
// language from public sources, in Indonesian (RULES) and English (RULES_EN), with the same ids and sources; the
// assistant cites rules by id, and only these links may appear in its answers. General guidance, not legal advice:
// the student is pointed to the official channels.

export type Rule = { id: string; title: string; text: string; source: { name: string; url: string | null } }

export const RULES: readonly Rule[] = [
  {
    id: 'R1',
    title: 'KIP Kuliah: apa yang dibiayai',
    text: 'KIP Kuliah adalah bantuan biaya pendidikan dari pemerintah untuk mahasiswa dari keluarga kurang mampu yang berprestasi. Bantuan terdiri dari biaya pendidikan yang dibayarkan langsung ke perguruan tinggi dan bantuan biaya hidup yang disalurkan ke rekening mahasiswa. Penyalurannya dikelola Puslapdik Kemdikti.',
    source: { name: 'KIP Kuliah Kemdikti', url: 'https://kip-kuliah.kemdikbud.go.id/' },
  },
  {
    id: 'R2',
    title: 'KIP Kuliah: dana tidak sesuai',
    text: 'Bila bantuan biaya hidup yang masuk ke rekening berbeda dari yang dijanjikan, mahasiswa bisa melapor ke bagian kemahasiswaan kampus, ke Puslapdik lewat kanal pengaduan KIP Kuliah, atau ke LLDIKTI wilayah kampus. Di ELISE, tanda tangan jumlah yang benar-benar diterima membuat pencairan tercatat "Diterima kurang", terlihat oleh pemberi dana dan auditor.',
    source: { name: 'KIP Kuliah Kemdikti', url: 'https://kip-kuliah.kemdikbud.go.id/' },
  },
  {
    id: 'R3',
    title: 'UKT',
    text: 'Uang Kuliah Tunggal (UKT) adalah biaya kuliah per semester yang ditetapkan per kelompok sesuai kemampuan ekonomi. Mahasiswa yang kemampuan ekonominya berubah dapat mengajukan peninjauan kembali UKT ke kampusnya. Tarif resmi tiap kampus tercatat di ELISE, jadi tagihan bisa dibandingkan dengan tarif itu.',
    source: { name: 'Kemdikti', url: 'https://kemdiktisaintek.go.id/' },
  },
  {
    id: 'R4',
    title: 'Keberatan nilai di ELISE',
    text: 'Keberatan atas satu nilai diajukan dari halaman Nilai & bukti, tombol Ajukan keberatan: tulis alasannya, lalu dompet digital Anda menandatanganinya. Kampus menanggapi dan menyelesaikannya (diterima atau ditolak). Keberatan yang 14 hari tanpa langkah baru tercatat lewat tenggat dan terlihat oleh PDDikti. Nilai yang diterima keberatannya diperbaiki lewat revisi laporan kampus.',
    source: { name: 'Panduan ELISE (portal ini)', url: null },
  },
  {
    id: 'R5',
    title: 'LLDIKTI',
    text: 'Lembaga Layanan Pendidikan Tinggi (LLDIKTI) membina perguruan tinggi di wilayahnya. Mahasiswa bisa mengadukan masalah layanan akademik atau keuangan kampus ke LLDIKTI wilayah kampusnya setelah jalur di kampus tidak menyelesaikan masalah.',
    source: { name: 'Kemdikti', url: 'https://kemdiktisaintek.go.id/' },
  },
  {
    id: 'R6',
    title: 'Ombudsman dan LAPOR!',
    text: 'Ombudsman Republik Indonesia menerima laporan dugaan maladministrasi pelayanan publik, termasuk oleh perguruan tinggi negeri dan instansi pendidikan, biasanya setelah pelapor mengadu lebih dulu ke instansi yang bersangkutan. Pengaduan pelayanan publik juga bisa disampaikan lewat LAPOR! (SP4N-LAPOR!).',
    source: { name: 'Ombudsman RI', url: 'https://ombudsman.go.id/' },
  },
  {
    id: 'R7',
    title: 'LAPOR!',
    text: 'SP4N-LAPOR! adalah kanal pengaduan pelayanan publik nasional; laporan diteruskan ke instansi yang berwenang.',
    source: { name: 'LAPOR!', url: 'https://www.lapor.go.id/' },
  },
  {
    id: 'R8',
    title: 'Status di ELISE',
    text: 'Terverifikasi: data kampus dan hasil pemeriksaan PDDikti sama. Data berbeda: keduanya tidak sama. Menunggu pemeriksaan: PDDikti belum memeriksa. Tidak dibukukan kampus: bank menerima pembayaran, kampus belum mencatatnya. Bayar ganda: biaya yang sama dibayar lebih dari sekali. Diterima utuh / Diterima kurang: penerima menandatangani jumlah yang sama / berbeda dengan yang dijanjikan.',
    source: { name: 'Istilah ELISE (portal ini)', url: null },
  },
]

export const RULES_EN: readonly Rule[] = [
  {
    id: 'R1',
    title: 'KIP Kuliah: what it pays for',
    text: "KIP Kuliah is government aid for students from low-income families who do well in their studies. It covers tuition, paid directly to the university, and a living allowance, paid into the student's bank account. Puslapdik at Kemdikti manages the payments.",
    source: { name: 'KIP Kuliah Kemdikti', url: 'https://kip-kuliah.kemdikbud.go.id/' },
  },
  {
    id: 'R2',
    title: 'KIP Kuliah: the wrong amount arrived',
    text: 'If the living allowance that reaches your account differs from the promised amount, you can report it to the student affairs office on campus, to Puslapdik through the KIP Kuliah complaint channel, or to the LLDIKTI office for your campus region. In ELISE, when you confirm the amount you actually received, the payment is recorded as "Received short", which the funder and auditors can see.',
    source: { name: 'KIP Kuliah Kemdikti', url: 'https://kip-kuliah.kemdikbud.go.id/' },
  },
  {
    id: 'R3',
    title: 'Tuition (UKT)',
    text: "Uang Kuliah Tunggal (UKT) is the tuition fee per semester, set by group according to what a family can afford. If your financial situation changes, you can ask your campus to review your UKT. Each campus's official fees are recorded in ELISE, so a bill can be compared with them.",
    source: { name: 'Kemdikti', url: 'https://kemdiktisaintek.go.id/' },
  },
  {
    id: 'R4',
    title: 'Grade objections in ELISE',
    text: 'You object to a single grade from the Grades & proofs page with the File an objection button: write your reason, then your digital wallet signs it. The campus responds and then decides (accepted or rejected). An objection with no new step for 14 days is marked overdue, and PDDikti can see it. A grade whose objection is accepted is corrected through a revised campus report.',
    source: { name: 'ELISE guide (this portal)', url: null },
  },
  {
    id: 'R5',
    title: 'LLDIKTI',
    text: 'The Higher Education Service Institution (LLDIKTI) oversees the universities in its region. You can complain to the LLDIKTI office for your campus region about academic or financial services once the campus channels have not solved the problem.',
    source: { name: 'Kemdikti', url: 'https://kemdiktisaintek.go.id/' },
  },
  {
    id: 'R6',
    title: 'Ombudsman and LAPOR!',
    text: 'The Ombudsman of the Republic of Indonesia takes reports of suspected maladministration in public services, including by state universities and education agencies, usually after you have first complained to the institution itself. Public service complaints can also be sent through LAPOR! (SP4N-LAPOR!).',
    source: { name: 'Ombudsman RI', url: 'https://ombudsman.go.id/' },
  },
  {
    id: 'R7',
    title: 'LAPOR!',
    text: 'SP4N-LAPOR! is the national complaint channel for public services; reports are passed on to the institution in charge.',
    source: { name: 'LAPOR!', url: 'https://www.lapor.go.id/' },
  },
  {
    id: 'R8',
    title: 'Statuses in ELISE',
    text: 'Verified: the campus data and the PDDikti check match. Data differs: they do not match. Awaiting review: PDDikti has not checked yet. Not booked by the campus: the bank received a payment that the campus has not recorded. Double charge: the same fee was paid more than once. Received in full / Received short: the recipient confirmed the same / a different amount than promised.',
    source: { name: 'ELISE glossary (this portal)', url: null },
  },
]

/** The rulebook in the student's language. */
export const RULES_BY_LANG = { id: RULES, en: RULES_EN } as const

export const RULE_URLS = [...new Set(RULES.flatMap(r => (r.source.url ? [r.source.url] : [])))]
