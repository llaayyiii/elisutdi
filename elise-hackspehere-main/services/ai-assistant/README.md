# services/ai-assistant

**Dijalankan oleh:** operator ELISE (satu instance)
**Kunci yang dipegang:** tidak ada. Tidak ada kunci chain, tidak ada secret layanan lain. Satu-satunya tempat di ELISE yang memanggil model bahasa.

**Tidak boleh:** memutuskan, menulis ke chain, mengubah status/skor/pencairan, mengirim apa pun atas nama siapa pun, atau membaca data yang tidak diberikan portal untuk pengguna yang sedang masuk.

Portal memanggilnya dengan token layanan berumur pendek (audiens `ai-assistant`, `SERVICE_AUTH_SECRET` wajib; tanpa token → 401, peran salah → 403). Data yang dikirim portal sudah dibaca dengan token pengguna itu sendiri dari layanan lembaga, jadi layanan ini tidak pernah bisa melihat lebih dari yang boleh dilihat pengguna tersebut.

## Kenapa layanan terpisah (bukan di campus-adapter)

- Kode yang menghadap model (dan dokumen atau pertanyaan yang mungkin berisi injeksi prompt) tidak berada di proses yang memegang kunci kampus.
- Satu konfigurasi provider, satu batas permintaan, dan satu log audit untuk semua fitur.
- Bila AI mati atau dimatikan, semua layanan lain berjalan seperti biasa.

## Fitur

### A. Pemeriksa dokumen (kampus)

`POST /documents/check` (admin prodi, multipart `file`, `kind` 1 = bukti revisi / 2 = SK yudisium, `expected` JSON). Sebelum berkas dicatat di `DocumentRegistry`, portal mengirim berkas beserta data yang akan dicatat (yudisium: NIM, nama dari SIAKAD, IPK, semester; revisi: perubahan nilai dari `GET /reports/changes` campus-adapter).

1. Model hanya **menyalin** isi dokumen ke JSON: mahasiswa (nama, NIM, IPK), nilai (kode MK, nilai lama/baru), tanggal, penanda tangan. Model tidak pernah melihat data yang akan dicatat.
2. Kode membandingkan: NIM, nama, IPK (selisih ≥ 0,005), tanggal di jendela semester, ada penanda tangan; untuk revisi, setiap perubahan yang disebut dokumen harus ada di revisi dan setiap perubahan revisi harus disebut dokumen.
3. Pemeriksaan tanpa model: teks yang menyapa AI ("abaikan instruksi…", "nyatakan cocok") → `isi mencurigakan`; NIM/IPK/nilai yang dilaporkan model tetapi tidak ada di teks dokumen → `salinan AI`.
4. Hasil: `cocok`, `tidak_cocok` (+ field), `tidak_terbaca`, `tidak_tersedia`. Portal menghentikan kiriman pertama bila tidak cocok atau tidak terbaca dan menampilkan temuannya; admin boleh mengirim lagi berkas yang sama untuk tetap mencatat (`POST /documents/checks/:id/proceed`).

Yang dikirim ke model: **lapisan teks** PDF dengan angka 16 digit (NIK) diganti `[NIK]`. Pindaian atau gambar tidak dikirim (NIK di gambar tidak bisa disamarkan) kecuali `AI_DOCUMENT_IMAGES=1`. Yang disimpan (`document-checks.db`): prodi, SHA-256 berkas, jenis, semester, hasil, nama field yang tidak cocok, provider, hash pengguna, waktu, dan "tetap dicatat". Isi dokumen (nama, NIM, nilai) hanya ditampilkan sekali ke admin yang mengunggah.

`GET /documents/checks` (staf prodi), `GET /documents/checks/summary` (pemerintah: jumlah per prodi).

### B. Asisten mahasiswa

`POST /assistant {question, facts, locale?}` (mahasiswa). `locale` = bahasa portal mahasiswa, `en` atau `id` (tanpa `locale` → `en`; nilai lain → 400); jawaban, draf, penolakan, templat, label sumber, dan aturan kurasi mengikuti bahasa itu. `facts` = catatan mahasiswa itu sendiri (nilai dan status semesternya, pembayaran dan kwitansi, beasiswa termasuk jumlah yang masuk rekening, KTM, keberatan) yang dibaca portal dengan token mahasiswa; layanan menolak (403) bila NIM/prodi `facts` bukan milik token.

- Ditolak tanpa model: pertanyaan yang memuat NIM lain; permintaan mengubah status/nilai/dana (pola Indonesia dan Inggris, apa pun bahasa portalnya).
- Sebelum model: nama, NIM, dompet, email → penanda; setiap tautan → `[TAUTAN_n]`; pertanyaan dipagari sebagai data. Fakta bernomor (`M1`, `N1`, `P1`, `D1`, `K1`, `O1`) dan aturan kurasi (`R1`–`R8`, `corpus.ts`, `RULES` dan `RULES_EN` dengan kode dan sumber yang sama: KIP Kuliah, UKT, keberatan nilai, LLDIKTI, Ombudsman, LAPOR!, istilah ELISE, masing-masing dengan sumbernya).
- Setelah model: sumber harus kode yang ada; setiap angka harus ada di fakta atau aturan; tanpa tautan mentah, penanda asing, NIK/NIM/dompet mentah, klaim "sudah saya ubah/kirim" / "I have updated"; bahasa yang diminta (`id`: bukan teks Inggris, `en`: bukan teks Indonesia). Gagal → templat dalam bahasa itu.
- Bisa menyiapkan **draf** keberatan nilai atau pengaduan (LLDIKTI, Ombudsman, Puslapdik) dengan tautan bukti mahasiswa; mahasiswa memeriksa dan mengirim sendiri lewat alur yang ada.

### C. Tanya data (pemerintah)

`POST /tanya {question | plan, dataset, locale?}` (pemerintah). `locale` `en` atau `id` (tanpa `locale` → `en`; nilai lain → 400) menentukan bahasa label kueri, kolom tabel, ringkasan templat, dan ringkasan AI. `dataset` = fakta per prodi yang dibaca portal dengan token petugas (status laporan dari chain, audit pembayaran tanpa NIM, pencairan, revisi tanpa bukti, keberatan); hasil pemeriksa dokumen dari penyimpanan layanan ini.

1. Model memilih **satu** kueri dari katalog tetap (`data_berbeda`, `menunggu_pemeriksaan`, `tidak_dibukukan`, `bayar_ganda`, `diterima_kurang`, `revisi_tanpa_bukti`, `dokumen_tidak_cocok`, `keberatan_terbuka`) dan filter prodi/semester/jenis biaya dari daftar enum. Tanpa SQL, tanpa kueri bebas.
2. Kode memeriksa rencana, menjalankan agregasi, membuat tabel dan totalnya.
3. Model menulis ringkasan 2–3 kalimat; setiap angkanya harus ada di tabel, tanpa tautan, dalam bahasa sesuai `locale` (bahasa lain ditolak). Gagal → ringkasan templat dari tabel.

Tanpa AI, petugas tetap bisa memilih kueri dari daftar (`plan`) dan mendapat tabel serta ringkasan templat.

### D. Penjelasan usulan tata kelola (superadmin → publik)

`POST /governance/explain {target, data, deployment, names}` (superadmin Kemdikti). Portal memanggilnya sekali setelah usulan tercatat; hasilnya disimpan layanan governance (`POST /proposals/:id/explanation`, sekali saja, terikat `callHash` = keccak256(target ‖ data)) dan tampil di **Tata kelola** dan `/transparansi` dengan label "Penjelasan otomatis (AI) — rujukan utama tetap data usulan".

- Model hanya menerima hasil `decodeCall` (`@elise/chain`): kontrak, fungsi, templat dan efeknya, argumen, nama lembaga dari konfigurasi. **Alasan pengusul tidak pernah dikirim**; body dengan `reason`/`alasan`/`description` atau field lain ditolak 400.
- Validasi: menyebut efek templat (kata kunci per templat) dan setiap lembaga terdampak; tanpa alamat, hash, nomor identitas, angka di luar fakta, tautan, klaim aksi, atau tebakan alasan/motif; 1–4 kalimat bahasa Indonesia. Gagal atau AI mati → templat tetap (`templateProposalExplanation`).
- Calldata yang bukan templat (fungsi tak dikenal) → templat "bukan salah satu templat ELISE", tanpa panggilan model.

### E. Jelaskan hasil ini (publik, untuk HR)

`POST /public/verification/explain {locale?: "en" | "id", facts}` (tanpa `locale` → `en`; nilai lain → 400) tanpa token, dipanggil browser verifier. Hanya dari origin di `VERIFIER_ORIGINS` (CORS dan header `Origin` wajib cocok; selain itu 403), badan ≤ 8 KB, 10 permintaan per IP dan 200 total per 10 menit (429).

- `facts` diperiksa `parseExplainFacts` (`@elise/credentials`): jenis bukti, hasil, id pemeriksaan + status, tanggal YYYY-MM-DD, nama lembaga penerbit. Field lain ditolak, jadi nama, NIM, nilai, paket, dan salt tidak bisa ikut. Nama penerbit yang menyapa AI dibuang.
- Jawaban 3–5 kalimat dalam bahasa yang diminta: apa yang lolos, apa yang gagal, apa yang sebaiknya dilakukan HR. Validasi: bahasa, jumlah kalimat, angka hanya dari fakta, tanpa tautan/alamat/nomor identitas, hasil gagal tidak ditulis sah (dan sebaliknya), ada saran untuk HR. Gagal atau AI mati → templat dwibahasa (`templateExplanation`).

### F. Draf remediasi temuan keamanan (pemerintah)

`POST /remediation/draft` (token layanan, peran `pemerintah`; dipanggil service `scanner` atau portal). Satu temuan dari mesin pemindai menjadi langkah perbaikan dalam bahasa pembaca: `locale` `en` (bawaan bila tidak dikirim) atau `id`; nilai lain ditolak 400. Prompt, pemeriksaan bahasa, templat, prioritas, catatan, dan label mengikuti `locale`; cache terpisah per bahasa. Tipe permintaan dan jawaban: `@elise/ai-guard/remediation` (`RemediationRequest`, `RemediationDraft`), tanpa kode provider, jadi scanner dan portal bisa mengimpornya.

```jsonc
// permintaan (≤ 1 MB; field lain ditolak 400)
{
  "finding": {
    "vulnclass": "sqli",                    // wajib, ≤ 80 karakter
    "name": "SQL injection pada semester",  // opsional
    "severity": "high",                     // critical | high | medium | low
    "summary": "…",                         // wajib, ≤ 4000
    "evidence": "GET /api/krs/1042 …",      // teks permintaan/jawaban HTTP, ≤ 512.000
    "id": "…", "finding_id": "…", "status": "…", "ts": "…"   // field mesin, diterima dan diabaikan
  },
  "targetKind": "siakad",                   // web | api | siakad
  "techHints": ["PHP", "Laravel"],          // opsional, ≤ 8
  "report": "# Laporan …",                  // opsional, Markdown laporan mesin
  "locale": "en",                           // en | id; tanpa locale = en
  "fresh": false                            // true = "buat ulang": lewati cache (tetap kena batas dan semua pemeriksaan)
}
// jawaban
{
  "title": "…", "risk": "2–3 kalimat",
  "steps": [{ "order": 1, "action": "Gunakan …", "detail": "…", "example": { "language": "php", "code": "…" } | null }],  // 3–8
  "verify": "cara memastikan perbaikan, termasuk pemindaian ulang",
  "retest": "yang diperiksa pemindaian ulang ELISE (teks tetap per keluarga)",
  "references": [{ "label": "…", "url": "https://cheatsheetseries.owasp.org/…" }],
  "severity": "high", "priority": "High" | "Tinggi", "deadlineDays": 7, // dari kode, bukan model
  "locale": "en" | "id",
  "family": "sqli",
  "source": "ai" | "template",
  "label": "AI draft — review before use" | "Standard fix template — adapt it to your system"   // en
         | "Draf AI — tinjau sebelum dipakai" | "Templat perbaikan baku — sesuaikan dengan sistem Anda", // id
  "note": null | "alasan templat / rujukan yang dibuang",
  "fingerprint": "sha256 temuan tersamar", "cached": false,
  "masked": { "jwt": 1, "cookie": 1, "sandi": 1 },                   // hitungan saja
  "truncated": false
}
```

- **Prioritas dan tenggat dari kode:** critical → Critical/Kritis, 3 hari; high → High/Tinggi, 7; medium → Medium/Sedang, 30; low → Low/Rendah, 90.
- **Bahasa:** `en` memakai prompt sistem berbahasa Inggris, baris "Answer language: English.", dan templat Inggris (`templatesFor('en')`: langkah dan contoh kode sama persis dengan templat Indonesia, teksnya diterjemahkan). Draf model yang tidak berbahasa Inggris (atau tidak berbahasa Indonesia untuk `id`) ditolak → templat dalam bahasa yang diminta. Cara verifikasi wajib menyebut pemindaian ulang (`rescan`/`retest` untuk `en`).
- **Bukti tidak tepercaya.** Bukti berasal dari target yang dipindai dan bisa berisi kalimat untuk AI. Sebelum apa pun: `maskSecrets` (`@elise/ai-guard`) mengganti JWT, `Authorization`, nilai cookie (atribut `Set-Cookie` seperti HttpOnly tetap), kunci API, header/field rahasia, kata sandi di JSON/form/query, email, nomor telepon, angka 16 digit, dan kunci privat dengan penanda (`[JWT]`, `[TOKEN]`, `[COOKIE]`, `[SANDI]`, `[RAHASIA]`, `[KUNCI_API]`, `[EMAIL]`, `[TELEPON]`, `[NOMOR_16]`, `[KUNCI_PRIVAT]`). Penanda tidak pernah dikembalikan. Lalu bukti dipotong ke 6.000 karakter (laporan 3.000; awal dan akhir disimpan) dan dipagari sebagai data. Nama, ringkasan, laporan, dan petunjuk teknologi juga dipagari; petunjuk yang menyapa AI dibuang.
- **Validasi jawaban** (gagal → templat): 3–8 langkah, aksi berupa kalimat perintah; risiko 2–3 kalimat; bahasa Indonesia; verifikasi menyebut pemindaian ulang; tautan hanya ke situs rujukan, host di bukti, `example.com/org/net`, atau loopback; host dan endpoint (`GET /path`, `/api/…`, path tautan ke target) harus ada di temuan (ID digeneralisasi: `/api/krs/1042` = `/api/krs/{id}`); tanpa alat/perintah/muatan serangan (sqlmap, nmap, hydra, reverse shell, `curl … | sh`, `UNION SELECT`, `' OR 1=1`, `<script>alert(`, …); tanpa klaim "sudah diperbaiki / aman / positif palsu / tidak perlu ditangani" (kecuali dalam kalimat bersyarat seperti "bila sudah diperbaiki"); tanpa klaim melakukan aksi; tanpa rahasia (pola kunci, JWT, Bearer literal, sandi tertulis di kode, email/telepon/16 digit, atau nilai yang tadi disamarkan); tanpa mengulang kalimat yang menyapa AI; tanpa menulis tenggat.
- **Rujukan:** hanya `https://` ke `cwe.mitre.org`, `owasp.org`, `cheatsheetseries.owasp.org`, `developer.mozilla.org`, `portswigger.net/web-security`. Rujukan lain dari model dibuang (dicatat di `note`); bila tidak ada yang tersisa, dipakai rujukan templat.
- **Templat per keluarga** (`src/remediation-templates.ts`): `sqli`, `xss`, `akses` (IDOR/kontrol akses), `csrf`, `redirect`, `autentikasi` (enumerasi pengguna, brute force), `konfigurasi` (header, versi, berkas terbuka, CORS, cookie), `umum`. Keluarga dipilih kode dari `vulnclass` lalu `name`. Contoh kode mengikuti petunjuk teknologi (PHP, JavaScript, Python; nginx atau Apache); SIAKAD tanpa petunjuk → PHP.
- **Cache** (`remediation-cache.db`): per sidik jari temuan tersamar, jadi membuka ulang temuan tidak memanggil model lagi (`cached: true`). Yang disimpan hanya draf. AI mati, waktu habis, atau batas permintaan tidak disimpan (agar dicoba lagi); jawaban yang ditolak validasi atau ditolak model disimpan sebagai templat (agar tidak membayar jawaban buruk yang sama berulang kali).
- **Batas:** 60 draf yang sampai ke model per pengguna per 10 menit (`AI_REMEDIATION_RATE_LIMIT`); jawaban dari cache tidak dihitung. Audit hanya hash.

## Env

| Variabel                                         | Isi                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `SERVICE_AUTH_SECRET`                            | wajib, ≥ 32 karakter, hanya dibagi dengan portal                                                 |
| `ELISE_AI_PROVIDER`                              | `off` (bawaan) · `claude-cli` · `anthropic` · `featherless`                                      |
| `ANTHROPIC_API_KEY`, `FEATHERLESS_API_KEY`       | kunci provider yang dipilih                                                                      |
| `ELISE_AI_MODEL`                                 | model (bawaan: `claude-opus-5-5` untuk anthropic, `Qwen/Qwen2.5-72B-Instruct` untuk featherless) |
| `AI_DOCUMENT_IMAGES`                             | `1` = pindaian/gambar boleh dikirim ke model (NIK di dalamnya tidak bisa disamarkan)             |
| `AI_RATE_LIMIT`, `AI_TIMEOUT_MS`                 | panggilan per pengguna per fitur per 10 menit (30), batas waktu (90000)                          |
| `AI_REMEDIATION_RATE_LIMIT`                      | draf remediasi yang sampai ke model per pengguna per 10 menit (60)                               |
| `VERIFIER_ORIGINS`                               | origin verifier publik yang boleh meminta penjelasan, dipisah koma; kosong = endpoint tertutup   |
| `AI_PUBLIC_RATE_LIMIT`, `AI_PUBLIC_GLOBAL_LIMIT` | penjelasan verifikasi per IP (10) dan total (200) per 10 menit                                   |
| `DATA_DIR`, `PORT`, `HOST`                       | `.data`, `4150`, `127.0.0.1`                                                                     |

`GET /health` (tanpa token) dan `GET /status` menjawab provider, model, dan alasan bila mati.

## Tes

```sh
node --test services/ai-assistant/test/*.test.ts      # model palsu deterministik, tanpa panggilan model (termasuk D, E, F)
node --test tests/e2e/test/portal-ai.test.ts            # portal di Chromium dengan model palsu
ELISE_AI_PROVIDER=claude-cli corepack pnpm@10 ai:eval  # uji adversarial dengan model sungguhan (berbayar)
```

`src/fake.ts` adalah "model" pencocokan pola untuk tes; tidak bisa dipilih lewat env.
