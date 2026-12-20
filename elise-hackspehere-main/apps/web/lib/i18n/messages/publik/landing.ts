// The public landing page (`/`) and its header and footer.
import { defineMessages } from '../../core.ts'

export default defineMessages({
  en: {
    'publik.landing.preview.diagram': 'FEATURE WORKFLOW',
    'publik.landing.preview.seal': 'Report commitment',
    'publik.landing.preview.dual': 'Two-party verification',
    'publik.landing.preview.merkle': 'Data fingerprints',
    'publik.landing.preview.id': 'Digital diploma',
    'publik.landing.preview.proof': 'Selective disclosure',
    'publik.landing.preview.scan': 'Proof verification',
    'publik.landing.preview.chain': 'Public anchoring',
    'publik.landing.preview.flow': 'Payments & scholarships',
    'publik.landing.preview.report': 'Semester report',
    'publik.landing.preview.commit': 'Commit report fingerprint',
    'publik.landing.preview.reveal': 'Reveal after both commitments',
    'publik.landing.preview.campus': 'Campus',
    'publik.landing.preview.attester': 'PDDikti',
    'publik.landing.preview.siakad': 'Source: SIAKAD',
    'publik.landing.preview.feeder': 'Source: Neo Feeder',
    'publik.landing.preview.compare': 'Compare report fingerprints',
    'publik.landing.preview.grades': 'Course records',
    'publik.landing.preview.graduation': 'Graduation decision',
    'publik.landing.preview.merkleRoot': 'Report Merkle root',
    'publik.landing.preview.campusData': 'Academic source data stays at the campus',
    'publik.landing.preview.issue': 'Issue diploma to graduate wallet',
    'publik.landing.preview.select': 'Choose courses',
    'publik.landing.preview.share': 'Include in shared proof',
    'publik.landing.preview.undisclosed': 'Other courses',
    'publik.landing.preview.countOnly': 'Only their count is shown',
    'publik.landing.preview.proofInput': 'Diploma proof',
    'publik.landing.preview.signature': 'Check issuer signature',
    'publik.landing.preview.merkleProof': 'Check Merkle proof',
    'publik.landing.preview.publicRecord': 'Check public anchor',
    'publik.landing.preview.consortium': 'ELISE consortium network',
    'publik.landing.preview.anchorRecord': 'Anchor consortium block fingerprint',
    'publik.landing.preview.publicNetwork': 'Public network record',
    'publik.landing.preview.ukt': 'UKT',
    'publik.landing.preview.payment': 'Pay tuition fee',
    'publik.landing.preview.receipt': 'Record payment receipt',
    'publik.landing.preview.scholarship': 'Scholarships',
    'publik.landing.preview.eligibility': 'Check eligibility',
    'publik.landing.preview.disbursement': 'Disburse funds',

    'publik.nav.label': 'Page navigation',
    'publik.nav.howItWorks': 'How it works',
    'publik.nav.modules': 'Modules',
    'publik.nav.useCases': 'Use cases',
    'publik.nav.transparency': 'Transparency',
    'publik.nav.verify': 'Verify',
    'publik.nav.home': 'Home',
    'publik.nav.signIn': 'Sign in',
    'publik.nav.dashboard': 'Dashboard',
    'publik.nav.openDashboard': 'Open dashboard',
    'publik.footer.prototype': '© 2026 ELISE · PROTOTYPE · SIMULATED DATA',

    'publik.landing.hero.eyebrow': 'Academic data integrity layer',
    'publik.landing.hero.title': 'Grades reported to the state, provable by anyone',
    'publik.landing.hero.check': 'Check grades or a diploma',
    'publik.landing.hero.scroll': 'SCROLL DOWN',

    'publik.landing.how.eyebrow': 'How it works',
    'publik.landing.how.title': 'Two institutions compute, neither can copy the other',
    'publik.landing.how.step1.title': 'The campus locks its report',
    'publik.landing.how.step1.body':
      'The semester report from SIAKAD is reduced to a single fingerprint. The campus records it on the ELISE network and sends the data to Neo Feeder.',
    'publik.landing.how.step2.title': 'PDDikti computes its own',
    'publik.landing.how.step2.body':
      'PDDikti reads the same data only from Neo Feeder, computes its own fingerprint, and locks it too without seeing the campus one.',
    'publik.landing.how.step3.title': 'Opened for review',
    'publik.landing.how.step3.body':
      'Once both are locked, both are opened. Matching fingerprints mean verified; different ones mean the data differs, visible to everyone.',
    'publik.landing.how.step4.title': 'Anyone can check',
    'publik.landing.how.step4.body':
      'Students share a grade or diploma proof. Employers check it in their browser, straight against the ELISE network, without signing in.',
    'publik.landing.how.existing.title': 'Built on the reporting that already exists',
    'publik.landing.how.existing.body':
      'Campuses keep sending the same data to Neo Feeder. Each institution holds its own key, and only data fingerprints go on the network, in line with Indonesia’s Personal Data Protection Law (UU PDP).',
    'publik.landing.how.tryCampus': 'Try it as a campus',

    'publik.landing.modules.title1': 'Eight',
    'publik.landing.modules.title2': 'parts',
    'publik.landing.modules.lead':
      'One flow from a grade in SIAKAD to a proof checked by an employer: locked reports, two-party checks, diplomas, public verification, and education funds.',
    'publik.landing.modules.openVerifier': 'Open the verification page',
    'publik.landing.module.seal.tag': 'Report locked',
    'publik.landing.module.seal.title': 'Lock first, open together',
    'publik.landing.module.seal.body':
      'The campus locks its report fingerprint first; the contents are opened only after PDDikti has locked its own result too.',
    'publik.landing.module.dual.tag': 'Two checkers',
    'publik.landing.module.dual.title': 'Two-party check',
    'publik.landing.module.dual.body':
      'PDDikti recomputes the report fingerprint from Neo Feeder alone. Two institutions, two keys, one status that is the same for everyone.',
    'publik.landing.module.merkle.tag': 'Academic data fingerprints',
    'publik.landing.module.merkle.title': 'Only fingerprints',
    'publik.landing.module.merkle.body':
      'Grades and graduation decisions form a Merkle tree. Its root is recorded on ELISE; academic source data stays at the campus.',
    'publik.landing.module.id.tag': 'Digital diploma',
    'publik.landing.module.id.title': 'A diploma backed by the graduation decision',
    'publik.landing.module.id.body':
      'The campus issues a digital diploma to the graduate’s wallet after the graduation decision is included in an aligned report.',
    'publik.landing.module.proof.tag': 'Choose what to show',
    'publik.landing.module.proof.title': 'Show only part',
    'publik.landing.module.proof.body':
      'Students choose which courses to include in a diploma proof. The verifier sees only the count of undisclosed courses.',
    'publik.landing.module.scan.tag': 'Independent proof',
    'publik.landing.module.scan.title': 'Check grade and diploma proofs',
    'publik.landing.module.scan.body':
      'The public verifier checks grade and diploma proofs. Checks depend on the proof type, including issuer signatures, Merkle proofs and public anchors. The result follows the submitted proof and available network records.',
    'publik.landing.module.chain.tag': 'Public anchoring',
    'publik.landing.module.chain.title': 'Compare against a public record',
    'publik.landing.module.chain.body':
      'The anchoring service records consortium block fingerprints on a public network. The verifier uses these records to check proofs.',
    'publik.landing.module.flow.tag': 'KIP · tuition (UKT)',
    'publik.landing.module.flow.title': 'Education funds',
    'publik.landing.module.flow.body':
      'UKT payments have receipts recorded through the bank service. Scholarship eligibility and disbursement are managed separately by the funding service.',

    'publik.landing.uses.title': 'Verifiable trust, wherever it matters',
    'publik.landing.uses.verification.title': 'Verify documents and credentials',
    'publik.landing.uses.verification.body':
      'Check supported documents and credentials against issuer signatures, fingerprints, and recorded evidence.',
    'publik.landing.uses.transactions.title': 'Trace payments and funding',
    'publik.landing.uses.transactions.body':
      'Compare payment records, receipts, and disbursement confirmations so differences can be identified and followed up.',
    'publik.landing.uses.accountability.title': 'Make changes accountable',
    'publik.landing.uses.accountability.body':
      'Review recorded changes, the reasons behind them, and the parties involved through a traceable history.',
    'publik.landing.uses.privacy.title': 'Control what you share',
    'publik.landing.uses.privacy.body':
      'Share the information needed for a check while keeping other supported fields undisclosed. Sensitive source data stays off-chain.',

    'publik.landing.start.eyebrow': 'Get started',
    'publik.landing.start.title': 'Try ELISE as a campus, PDDikti, or a student',
    'publik.landing.start.check': 'Check a proof',

    'publik.landing.footer.tagline': 'The national academic data integrity layer',
    'publik.landing.footer.access': 'Access',
    'publik.landing.footer.verify': 'Public verification',
    'publik.landing.footer.checkGrades': 'Check grades',
    'publik.landing.footer.checkDiploma': 'Check a diploma',
    'publik.landing.footer.transparency': 'Governance transparency',
    'publik.landing.footer.thisPage': 'On this page',
    'publik.landing.modules.signInRequired': 'Sign in to use this feature',
  },
  id: {
    'publik.landing.preview.diagram': 'ALUR FITUR',
    'publik.landing.preview.seal': 'Penguncian laporan',
    'publik.landing.preview.dual': 'Pemeriksaan dua pihak',
    'publik.landing.preview.merkle': 'Sidik jari data',
    'publik.landing.preview.id': 'Ijazah digital',
    'publik.landing.preview.proof': 'Pengungkapan terbatas',
    'publik.landing.preview.scan': 'Pemeriksaan bukti',
    'publik.landing.preview.chain': 'Penjangkaran publik',
    'publik.landing.preview.flow': 'Pembayaran & beasiswa',
    'publik.landing.preview.report': 'Laporan semester',
    'publik.landing.preview.commit': 'Kunci sidik jari laporan',
    'publik.landing.preview.reveal': 'Buka setelah kedua pihak mengunci',
    'publik.landing.preview.campus': 'Kampus',
    'publik.landing.preview.attester': 'PDDikti',
    'publik.landing.preview.siakad': 'Sumber: SIAKAD',
    'publik.landing.preview.feeder': 'Sumber: Neo Feeder',
    'publik.landing.preview.compare': 'Bandingkan sidik jari laporan',
    'publik.landing.preview.grades': 'Catatan mata kuliah',
    'publik.landing.preview.graduation': 'Keputusan yudisium',
    'publik.landing.preview.merkleRoot': 'Merkle root laporan',
    'publik.landing.preview.campusData': 'Data sumber akademik tetap di kampus',
    'publik.landing.preview.issue': 'Terbitkan ijazah ke dompet lulusan',
    'publik.landing.preview.select': 'Pilih mata kuliah',
    'publik.landing.preview.share': 'Sertakan dalam bukti',
    'publik.landing.preview.undisclosed': 'Mata kuliah lainnya',
    'publik.landing.preview.countOnly': 'Hanya jumlah ditampilkan',
    'publik.landing.preview.proofInput': 'Bukti ijazah',
    'publik.landing.preview.signature': 'Periksa tanda tangan penerbit',
    'publik.landing.preview.merkleProof': 'Periksa bukti Merkle',
    'publik.landing.preview.publicRecord': 'Periksa jangkar publik',
    'publik.landing.preview.consortium': 'Jaringan konsorsium ELISE',
    'publik.landing.preview.anchorRecord': 'Jangkarkan sidik jari blok konsorsium',
    'publik.landing.preview.publicNetwork': 'Catatan jaringan publik',
    'publik.landing.preview.ukt': 'UKT',
    'publik.landing.preview.payment': 'Bayar tagihan UKT',
    'publik.landing.preview.receipt': 'Catat bukti pembayaran',
    'publik.landing.preview.scholarship': 'Beasiswa',
    'publik.landing.preview.eligibility': 'Periksa kelayakan',
    'publik.landing.preview.disbursement': 'Salurkan dana',

    'publik.nav.label': 'Navigasi halaman',
    'publik.nav.howItWorks': 'Cara kerja',
    'publik.nav.modules': 'Modul',
    'publik.nav.useCases': 'Kegunaan',
    'publik.nav.transparency': 'Transparansi',
    'publik.nav.verify': 'Verifikasi',
    'publik.nav.home': 'Beranda',
    'publik.nav.signIn': 'Masuk',
    'publik.nav.dashboard': 'Dasbor',
    'publik.nav.openDashboard': 'Buka dasbor',
    'publik.footer.prototype': '© 2026 ELISE · PROTOTIPE · DATA SIMULASI',

    'publik.landing.hero.eyebrow': 'Lapisan integritas data akademik',
    'publik.landing.hero.title': 'Nilai yang dilaporkan ke negara, bisa dibuktikan siapa saja',
    'publik.landing.hero.check': 'Cek nilai atau ijazah',
    'publik.landing.hero.scroll': 'GULIR KE BAWAH',

    'publik.landing.how.eyebrow': 'Cara kerja',
    'publik.landing.how.title': 'Dua lembaga menghitung, tidak ada yang bisa menyontek',
    'publik.landing.how.step1.title': 'Kampus mengunci laporan',
    'publik.landing.how.step1.body':
      'Laporan semester dari SIAKAD diringkas menjadi satu sidik jari. Kampus mencatatnya di jaringan ELISE dan mengirim datanya ke Neo Feeder.',
    'publik.landing.how.step2.title': 'PDDikti menghitung sendiri',
    'publik.landing.how.step2.body':
      'PDDikti membaca data yang sama hanya dari Neo Feeder, menghitung sidik jarinya sendiri, lalu ikut mengunci tanpa melihat milik kampus.',
    'publik.landing.how.step3.title': 'Dibuka untuk diperiksa',
    'publik.landing.how.step3.body':
      'Setelah keduanya terkunci, keduanya dibuka. Sidik jari sama berarti terverifikasi; berbeda berarti data berbeda, terlihat oleh semua pihak.',
    'publik.landing.how.step4.title': 'Siapa pun memeriksa',
    'publik.landing.how.step4.body':
      'Mahasiswa membagikan bukti nilai atau ijazah. Pemberi kerja memeriksanya di browser, langsung ke jaringan ELISE, tanpa login.',
    'publik.landing.how.existing.title': 'Berjalan di atas pelaporan yang sudah ada',
    'publik.landing.how.existing.body':
      'Kampus tetap mengirim data yang sama ke Neo Feeder. Setiap lembaga memegang kuncinya sendiri, dan yang masuk ke jaringan hanya sidik jari data, sesuai UU Pelindungan Data Pribadi.',
    'publik.landing.how.tryCampus': 'Coba sebagai kampus',

    'publik.landing.modules.title1': 'Delapan',
    'publik.landing.modules.title2': 'bagian',
    'publik.landing.modules.lead':
      'Satu alur dari nilai di SIAKAD sampai bukti dicek pemberi kerja: laporan yang dikunci, pemeriksaan dua pihak, ijazah, verifikasi publik, dan dana pendidikan.',
    'publik.landing.modules.openVerifier': 'Buka halaman verifikasi',
    'publik.landing.module.seal.tag': 'Laporan dikunci',
    'publik.landing.module.seal.title': 'Kunci dulu, buka bersama',
    'publik.landing.module.seal.body':
      'Kampus mengunci sidik jari laporannya lebih dulu; isinya baru dibuka setelah PDDikti juga mengunci hasil hitungannya sendiri.',
    'publik.landing.module.dual.tag': 'Dua pemeriksa',
    'publik.landing.module.dual.title': 'Pemeriksaan dua pihak',
    'publik.landing.module.dual.body':
      'PDDikti menghitung ulang sidik jari laporan hanya dari Neo Feeder. Dua lembaga, dua kunci, satu status yang sama untuk semua.',
    'publik.landing.module.merkle.tag': 'Sidik jari data akademik',
    'publik.landing.module.merkle.title': 'Hanya sidik jari',
    'publik.landing.module.merkle.body':
      'Nilai dan yudisium membentuk pohon Merkle. Root-nya dicatat di ELISE; data sumber akademik tetap di kampus.',
    'publik.landing.module.id.tag': 'Ijazah digital',
    'publik.landing.module.id.title': 'Ijazah dengan bukti yudisium',
    'publik.landing.module.id.body':
      'Kampus menerbitkan ijazah digital ke dompet lulusan setelah keputusan yudisium tercakup dalam laporan yang selaras.',
    'publik.landing.module.proof.tag': 'Pilih yang dibuka',
    'publik.landing.module.proof.title': 'Buka sebagian',
    'publik.landing.module.proof.body':
      'Mahasiswa memilih mata kuliah yang disertakan dalam bukti ijazah. Pemeriksa hanya melihat jumlah mata kuliah yang tidak dibuka.',
    'publik.landing.module.scan.tag': 'Bukti mandiri',
    'publik.landing.module.scan.title': 'Periksa bukti nilai dan ijazah',
    'publik.landing.module.scan.body':
      'Verifikator publik memeriksa bukti nilai dan ijazah. Pemeriksaan mengikuti jenis bukti, termasuk tanda tangan penerbit, bukti Merkle, dan jangkar publik. Hasil mengikuti bukti yang dikirim dan catatan jaringan yang tersedia.',
    'publik.landing.module.chain.tag': 'Penjangkaran publik',
    'publik.landing.module.chain.title': 'Bandingkan dengan catatan publik',
    'publik.landing.module.chain.body':
      'Layanan penjangkaran mencatat sidik jari blok konsorsium ke jaringan publik. Verifikator memakai catatan tersebut untuk memeriksa bukti.',
    'publik.landing.module.flow.tag': 'KIP · UKT',
    'publik.landing.module.flow.title': 'Dana pendidikan',
    'publik.landing.module.flow.body':
      'Pembayaran UKT memiliki bukti yang dicatat melalui layanan bank. Kelayakan dan penyaluran beasiswa dikelola terpisah oleh layanan pemberi dana.',

    'publik.landing.uses.title': 'Kepercayaan yang bisa dibuktikan, di mana pun dibutuhkan',
    'publik.landing.uses.verification.title': 'Verifikasi dokumen dan kredensial',
    'publik.landing.uses.verification.body':
      'Periksa dokumen dan kredensial yang didukung melalui tanda tangan penerbit, sidik jari, dan bukti pencatatan.',
    'publik.landing.uses.transactions.title': 'Telusuri pembayaran dan penyaluran dana',
    'publik.landing.uses.transactions.body':
      'Bandingkan catatan pembayaran, bukti transaksi, dan konfirmasi penyaluran agar perbedaan dapat diketahui dan ditindaklanjuti.',
    'publik.landing.uses.accountability.title': 'Perubahan yang dapat dipertanggungjawabkan',
    'publik.landing.uses.accountability.body':
      'Tinjau perubahan yang tercatat, alasan di baliknya, dan pihak yang terlibat melalui riwayat yang dapat ditelusuri.',
    'publik.landing.uses.privacy.title': 'Kendalikan data yang dibagikan',
    'publik.landing.uses.privacy.body':
      'Bagikan informasi yang diperlukan untuk pemeriksaan dan batasi pengungkapan field lain yang didukung. Data sumber sensitif tetap di luar chain.',

    'publik.landing.start.eyebrow': 'Mulai',
    'publik.landing.start.title': 'Coba ELISE sebagai kampus, PDDikti, atau mahasiswa',
    'publik.landing.start.check': 'Periksa bukti',

    'publik.landing.footer.tagline': 'Lapisan integritas data akademik nasional',
    'publik.landing.footer.access': 'Akses',
    'publik.landing.footer.verify': 'Verifikasi publik',
    'publik.landing.footer.checkGrades': 'Cek nilai',
    'publik.landing.footer.checkDiploma': 'Cek ijazah',
    'publik.landing.footer.transparency': 'Transparansi tata kelola',
    'publik.landing.footer.thisPage': 'Halaman ini',
    'publik.landing.modules.signInRequired': 'Masuk untuk menggunakan fitur',
  },
})
