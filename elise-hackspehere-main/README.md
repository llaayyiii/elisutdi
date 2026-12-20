# ELISE

## Demo live

| Layanan                      | URL                                                                                                               | Catatan                                                                                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Portal                       | https://elise.utdi.me                                                                                             | Masuk dengan akun demo `superadmin`, `admin.ksa`, `admin.ksb`, `pddikti`, `2305110002` (Siti), `2305110003` (Dimas); sandi `elise2026`. Bahasa Inggris bawaan, tombol EN/ID di atas |
| Verifikasi publik            | https://verify.utdi.me                                                                                            | Memeriksa bukti nilai, ijazah, KTM, kwitansi, dan dokumen langsung di browser                                                                                                       |
| API penjelasan AI            | https://api-v1.utdi.me                                                                                            | `POST /public/verification/explain`, hanya dipanggil dari verify.utdi.me                                                                                                            |
| API verifikasi pemberi kerja | https://hr-api.utdi.me                                                                                            | `POST /v1/verify`, `POST /v1/verify/batch`; spesifikasi di [/openapi.yaml](https://hr-api.utdi.me/openapi.yaml); kunci API diterbitkan superadmin di Portal › Employer API          |
| Chain publik                 | [AnchorRegistry di Base Sepolia](https://sepolia.basescan.org/address/0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1) | Sidik jari blok konsorsium dicatat di sini; lihat [Deployment publik](#deployment-publik)                                                                                           |

Berjalan di konsorsium Hyperledger Besu QBFT (4 validator) dengan anchoring ke Base Sepolia. Semua data adalah simulasi; mode demo membuat akun di atas bisa dipakai siapa saja.

Daftar lengkap fitur (English): [`docs/features.md`](docs/features.md).

## Peta folder

```
elise-v2/
├── apps/
│   ├── web/                 portal Kampus · Pemerintah · Mahasiswa (tanpa kunci)
│   └── verifier/            verifikasi publik nilai, ijazah, dokumen, kwitansi, KTM (statis, di browser)
├── services/                satu per lembaga, masing-masing memegang kuncinya sendiri
│   ├── campus-adapter/      kampus: snapshot, Neo Feeder, commitRoot, ijazah, KTM digital, keberatan, buku bayar, dokumen terenkripsi
│   ├── pddikti-attester/    PDDikti: baca Feeder, hitung ulang root, attestRoot
│   ├── bank-gateway/        bank mitra: catat struk, refund, tanda tarif dan bayar ganda
│   ├── kip-service/         pemberi dana (Puslapdik untuk KIP Kuliah, pemda, yayasan): cek penerima dan pencairan
│   ├── identity-relayer/    meneruskan tanda tangan DID mahasiswa (bayar gas)
│   ├── anchoring-job/       anchor blok konsorsium ke chain publik
│   ├── governance/          Kemdikti: superadmin dewan tata kelola (usulan dari templat + alasan, masa tunggu, jeda darurat)
│   ├── scanner/             Pemerintah: pintu masuk pemindaian keamanan web2 (verifikasi kepemilikan → mesin pemindai ELISE → laporan) dan pelacakan perbaikan per temuan (status, penanggung jawab, tenggat, uji ulang, draf langkah AI)
│   ├── ai-assistant/        AI tanpa kunci: pemeriksa dokumen, asisten mahasiswa, tanya data, penjelasan usulan dan hasil verifikasi, draf remediasi temuan keamanan
│   └── verify-api/          API verifikasi untuk pemberi kerja (HR, portal CPNS) dengan kunci API; tanpa kunci chain
├── packages/                kode bersama
│   ├── hashing/             leaf, Merkle, receipt hash (wajib identik di semua pihak)
│   ├── credentials/         VC v2, KTM digital, selective disclosure, DID, kwitansi
│   ├── chain/               ABI dan klien baca (tanpa kunci)
│   ├── stateproof/          verifikasi eth_getProof ke blok yang di-anchor
│   ├── ai-guard/            provider model, penyamaran data, pagar teks tak tepercaya, validator output, audit
│   └── ui/                  komponen tampilan bersama
├── contracts/               Foundry: src/, test/, script/
├── infra/
│   ├── besu/                konsorsium Hyperledger Besu QBFT, 4 validator di Docker (`pnpm besu:up`)
│   ├── local/               `pnpm demo`: seluruh stack lokal dengan satu perintah
│   └── docker/              image per service
├── mocks/                   tiruan pihak luar (jelas simulasi)
│   ├── neo-feeder/          web service Feeder PDDikti
│   ├── dukcapil/            verifikasi NIK (cocok / tidak cocok)
│   ├── siakad/              database akademik kampus
│   └── bank/                core banking bank mitra (VA, payout, refund)
├── scripts/                 deploy, fixture, seed demo
├── tests/
│   ├── e2e/                 uji lintas service di chain sungguhan
│   └── ai-eval/             uji adversarial lapisan AI
└── docs/
    ├── architecture/        diagram dan alur (daftar di docs/README.md)
    ├── threat-model/        ancaman, kontrol, asumsi kepercayaan
    └── decisions/           catatan keputusan (ADR)
```

## Status

Sudah berjalan: kontrak (`contracts/`), `packages/` hashing, chain, credentials, stateproof; mock SIAKAD, Neo Feeder, bank, dan Dukcapil; service campus-adapter (termasuk buku pembayaran dan tarif resmi), pddikti-attester, anchoring-job, bank-gateway, kip-service (satu instance per pemberi dana), identity-relayer (pengikatan NIK ke DID), governance (superadmin dewan tata kelola), ai-assistant (pemeriksa dokumen, asisten mahasiswa, tanya data, draf remediasi temuan keamanan; mati kecuali `ELISE_AI_PROVIDER` di-set); portal `apps/web` (nilai dengan impor CSV, pengguna prodi, pendaftaran prodi baru, pelaporan, ijazah, KTM digital dengan pas foto yang disetujui prodi, dokumen, keberatan nilai, identitas digital, pembayaran, beasiswa & bantuan dana, kwitansi, tata kelola, dan halaman publik `/transparansi`, asisten mahasiswa, tanya data); aplikasi `apps/verifier` (nilai, ijazah, dokumen, kwitansi, KTM); `infra/local`; dan `infra/besu` (konsorsium Besu QBFT 4 validator, alternatif anvil untuk chain konsorsium). Folder lain baru berisi README rancangan.

## Menjalankan

### Prasyarat

- **Node 24** (menjalankan `.ts` langsung, tanpa build)
- **pnpm 10** lewat corepack: `corepack enable` atau selalu pakai `corepack pnpm@10 …`
- **Foundry** (`forge`, `anvil`) di `~/.foundry/bin`: `curl -L https://foundry.paradigm.xyz | bash && foundryup`
- Untuk konsorsium Besu (opsional): Docker dengan `docker compose` (OrbStack atau Docker Desktop, ±1,5 GB RAM bebas)
- Untuk `test:e2e` portal dan verifier: Chromium dari Playwright (`npx playwright install chromium`); tanpa itu tes browser dilewati

### Demo satu perintah

```sh
corepack pnpm@10 install
corepack pnpm@10 demo             # semua jalan; Ctrl-C untuk berhenti
corepack pnpm@10 demo -- --reset  # mulai dari awal (chain, kontrak, data, akun portal)
```

Perintah ini menyalakan dua chain anvil, men-deploy kontrak, menjalankan mock SIAKAD, Neo Feeder, dan bank, semua service (termasuk bank-gateway dan dua layanan pemberi dana), verifier publik, dan portal. Pada deploy baru, cerita demo diisi otomatis: dua semester KSA Terverifikasi (yudisium Siti beserta SK yudisium yang dicatat di `DocumentRegistry`), ijazah Siti terbit sebagai SBT dan di-anchor ke chain publik, KTM digital terbit untuk Dimas, Putri, dan Bagus (KTM Bagus dicabut karena mengundurkan diri), revisi nilai di KSB (dengan bukti revisi yang tercatat) membuatnya Data berbeda, lalu tarif terbit, UKT dan biaya wisuda dibayar dan dibukukan, satu pembayaran tidak dibukukan kampus, KIP Kuliah dan Beasiswa Pemprov dicairkan, dan UKT Siti yang terbayar dua kali direfund. Tata kelola: superadmin Kemdikti mengusulkan masa berlaku maksimum KTM 540 hari (dijalankan setelah masa tunggu 120 detik) dan meninggalkan satu usulan dalam masa tunggu (izinkan bank mitra kedua mencatat pembayaran). Run berikutnya memakai chain dan data yang sama.

Setelah tertulis **"ELISE is ready"** (ringkasan launcher berbahasa Inggris), buka:

| Apa                         | Alamat                |
| --------------------------- | --------------------- |
| Portal (landing dan dasbor) | http://127.0.0.1:4720 |
| Verifikasi publik           | http://127.0.0.1:4700 |

Bila salah satu port sedang dipakai, launcher memilih port lain, jadi pakai URL yang dicetak di terminal.

### Akun demo portal

Semua akun memakai sandi `elise2026` (hanya aktif dengan `ELISE_DEMO=1`, yang di-set otomatis oleh `pnpm demo`). Di dasbor, tombol **Lihat sebagai** berpindah antar persona tanpa sandi.

| Login                      | Peran                                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `admin.ksa`                | Admin Kampus Simulasi A (S1 Informatika): nilai, pelaporan, yudisium, ijazah                                                                      |
| `dosen.ksa`                | Dosen Kampus A (hanya baca)                                                                                                                       |
| `admin.ksb`                | Admin Kampus Simulasi B (S1 Sistem Informasi)                                                                                                     |
| `superadmin`               | Superadmin Kemdikti: satu-satunya anggota dewan tata kelola dan guardian; juga memproses antrean PDDikti. Persona Pemerintah di **Lihat sebagai** |
| `pddikti`                  | Petugas PDDikti: antrean pemeriksaan dan status prodi                                                                                             |
| `lldikti`                  | Petugas LLDIKTI (hanya baca): audit pembayaran, beasiswa                                                                                          |
| `puslapdik`                | Petugas Puslapdik: membuat dana KIP Kuliah, memeriksa penerima, mencairkan                                                                        |
| `pemprov`                  | Petugas Dinas Pendidikan Provinsi: mengelola Beasiswa Pemprov (dana, batch, setujui, cairkan); dana KIP Kuliah hanya dibaca                       |
| `2305110002`               | Siti Rahmawati, lulusan dengan ijazah #1; refund dan KIP Kuliah menunggu tanda tangannya                                                          |
| `2305110001`               | Ahmad Fauzi: UKT-nya dibayar tetapi tidak dibukukan kampus                                                                                        |
| `2305110003`               | Dimas Pratama: punya KTM digital #1; penerima Beasiswa Pemprov (sudah dikonfirmasi)                                                               |
| `2307120001`, `2307120002` | Mahasiswa KSB: Putri (KTM aktif), Bagus (KTM dicabut, mengundurkan diri)                                                                          |

### Coba alurnya

Antarmuka portal, verifier publik, dan dokumen yang dibuat (kwitansi, KTM, ijazah cetak, ekspor CSV/PDF) berbahasa **Inggris secara bawaan**. Tombol **EN/ID** di bilah atas portal (juga di halaman depan, `/transparansi`, dan halaman masuk) atau Pengaturan › Bahasa beralih ke bahasa Indonesia; pilihannya disimpan di cookie. Verifier punya tombol EN/ID sendiri di header (disimpan di browser, atau `?lang=id` di URL). Nama menu dan label di langkah-langkah di bawah memakai bahasa Indonesia; padanan Inggrisnya ada di [`docs/i18n.md`](docs/i18n.md).

1. **`admin.ksb`** → Pelaporan: semester Ganjil 2025/2026 berstatus Data berbeda karena revisi nilai, lengkap dengan alasannya.
2. **`pddikti`** → Antrean PDDikti → **Proses antrean**. KSB kembali Terverifikasi setelah PDDikti menghitung ulang dari Neo Feeder.
3. **`2305110002`** → Ijazah: pilih mata kuliah yang dibuka, salin tautan, buka di verifier. Hasilnya terbukti dari blok yang di-anchor ke chain publik.
4. Ubah satu karakter di tautan itu lalu buka lagi: verifikasi gagal.
5. **`admin.ksa`** → Yudisium dan Ijazah: catat lulusan baru, terbitkan atau cabut ijazah.
6. **`2305110002`** → Pembayaran: kartu **Dompet** → **Pakai kunci dev demo (akun anvil #16)** (dengan Privy aktif: **Pakai dompet digital demo** dulu) (dompet demo di browser; kuncinya tidak pernah ke server). Refund UKT yang terbayar dua kali menunggu: **Konfirmasi refund diterima** menandatangani jumlah yang tiba di browser lalu diteruskan bank-gateway → "Refund diterima utuh". Bayar tagihan lain (UKT, wisuda) lewat virtual account. Setiap struk punya **Kwitansi** (cetak / simpan PDF, QR + tautan verifier).
7. **`2305110002`** → Beranda: **Perlu perhatian** mendaftar yang menunggu tindakan (refund atau beasiswa yang menunggu konfirmasi, tagihan UKT yang belum dibayar, "Diterima kurang" yang baru beserta langkah berikutnya, KTM yang berakhir dalam 30 hari, keberatan yang sudah ditanggapi), masing-masing menuju halamannya. Beasiswa & bantuan dana: KIP Kuliah 2025 sudah cair; isi jumlah yang diterima. Sama → "Diterima utuh"; ubah jumlahnya → peringatan lalu "Diterima kurang", terlihat oleh Puslapdik. Setelahnya ada **Bukti penerimaan dana**.
8. **`pddikti`** atau **`lldikti`** → Audit pembayaran: UKT Ahmad "Tidak dibukukan kampus" dengan NIM-nya, bayar ganda dan refund Siti, baris bersih dengan NIM disamarkan; filter per jenis biaya dan temuan.
9. **`admin.ksa`** → Pembayaran: buku pembayaran (dicatat bank vs dibukukan kampus), tombol **Bukukan**, refund untuk bayar ganda, dan **Tarif resmi** per jenis biaya (terbitkan versi baru beserta alasannya).
10. **`puslapdik`** → Beasiswa & bantuan dana: semua dana dari semua pemberi (KIP Kuliah dan Beasiswa Pemprov), batch baru dari daftar NIM, **Setujui**, **Cairkan**, dan status setiap penerima (Disetujui, Dibayar bank, Diterima utuh, Diterima kurang, Dibatalkan; lihat [`docs/istilah.md`](docs/istilah.md)). **`pemprov`** melihat halaman yang sama tetapi hanya bisa mengelola Beasiswa Pemprov; batch KIP Kuliah tampil tanpa tombol.
11. **`2305110003`** → KTM saya: kartu depan dan belakang; pilih data yang dibuka (NIM dan email tertutup secara bawaan), salin tautan atau pindai QR di bagian belakang, buka di verifier: "KTM asli dan AKTIF" tanpa NIM. **Unduh foto** lalu pilih berkas itu di verifier: foto cocok. **Unduh PNG**, **Unduh PDF**, dan **Cetak** berukuran kartu ID-1 (85,6 × 54 mm).
12. **`admin.ksa`** atau **`admin.ksb`** → KTM digital: daftar kartu dengan status dari chain, **Terbitkan KTM** ke dompet terdaftar mahasiswa aktif, **Perpanjang** ke akhir semester berikutnya, **Cabut…** dengan alasan. Tautan **KTM dicabut** yang dicetak launcher (Bagus) menulis DICABUT; ubah satu karakter tautan KTM mana pun: PALSU atau tidak bisa dibaca.
13. **`admin.ksa`** → Dokumen: SK yudisium Siti tercatat di chain; unggah arsip (mis. pindaian ijazah lama, PDF/PNG/JPEG ≤ 5 MB), **Periksa di verifier** lalu pilih berkas yang sama di `…/dokumen/`: tercatat dan berlaku; berkas lain atau yang diubah: tidak tercatat; **Cabut…** → verifier menulis dicabut. Berkas demo yang tercatat ditulis launcher ke `<data-dir>/dokumen/`. **`lldikti`** → Status prodi: revisi nilai setelah dilaporkan dan berapa yang tanpa bukti.
14. Tautan **Kwitansi tersembunyi** yang dicetak launcher: verifier menulis "Dibayar ke bank, tetapi belum dibukukan kampus". Ubah satu karakter angka di tautan kwitansi mana pun: "tidak terbukti".
15. **`2305110003`** → Keberatan saya: keberatan nilai IF2203 dari cerita demo masih DIAJUKAN. Di **Nilai & bukti**, **Ajukan keberatan** pada nilai lain: tulis alasan, dompet demo (kunci dev akun #18) menandatangani di browser, campus-adapter meneruskannya ke `ObjectionRegistry`.
16. **`admin.ksa`** → Keberatan: alasan dan jejaknya, **Tanggapi**, lalu **Selesaikan** (diterima / ditolak). Mahasiswa melihat status barunya. **`pddikti`** → Status prodi: jumlah keberatan terbuka dan lewat tenggat per prodi, tanpa isinya. **`admin.ksb`** → Keberatan: banding Bagus atas SI2201 yang DITERIMA dan menjadi dasar revisi.
17. **`2305110002`** → Identitas digital: DID Siti (`did:ethr:` + dompetnya) dengan NIK **terverifikasi Dukcapil**; hanya komitmen NIK ber-salt yang ada di chain. **Cabut pengikatan NIK** (pakai kunci dev demo di kartu Dompet), lalu ikat lagi: NIK `9901015403050002`, tanggal lahir 14-03-2005 (data simulasi). Tanggal lahir lain → "tidak cocok", tidak ada yang masuk chain.
18. **`pddikti`** → Identitas mahasiswa: jumlah mahasiswa dengan NIK terverifikasi per prodi, tanpa NIK atau dompet.
19. **`superadmin`** → Tata kelola: usulan #0 (masa berlaku KTM 540 hari) sudah dijalankan, #1 (izinkan bank mitra kedua mencatat pembayaran) dalam masa tunggu dengan hitung mundur. **Usulan baru** dari templat (mis. ganti kunci kampus) dengan alasan wajib → masa tunggu; **Tahan**, **Setujui**, **Jalankan** setelah masa tunggu, **Batalkan**; **Jeda darurat** dengan alasan menghentikan semua penulisan seketika (diakhiri lewat usulan "Akhiri jeda pencatatan"). Usulan yang mengenai satu prodi tampil di beranda admin prodi itu.
20. **`admin.ksa`** → Nilai: **Unduh templat CSV**, isi beberapa baris (mis. nilai semester 20252), **Periksa berkas**: setiap baris diperiksa terhadap SIAKAD (NIM prodi lain, huruf yang tidak sesuai skor, baris ganda ditolak dengan alasannya), lalu **Simpan** memasukkannya ke SIAKAD sekaligus. Nilai yang berubah di semester yang sudah dilaporkan menjadi revisi di Pelaporan. **`admin.ksa`** → Pengguna prodi: **Buat akun** dosen → salin tautan sekali pakai → buka di jendela privat, atur sandi: dosen hanya membaca; **Atur ulang sandi** dan **Nonaktifkan** berlaku seketika.
21. **`2305110003`** → KTM saya → **Pas foto**: pilih foto, atur potongan 3 × 4, **Kirim ke prodi**. **`admin.ksa`** → KTM digital → **Pas foto dari mahasiswa**: **Setujui** (atau **Tolak** dengan alasan), lalu **Perpanjang** KTM Dimas: kartu pengganti terbit dengan sidik jari foto barunya, dan kartu depan Dimas menampilkan foto itu. Fotonya hanya terlihat oleh Dimas dan staf prodi.
22. **`superadmin`** → Prodi & kampus: **Usulkan prodi baru** (templat "Daftarkan prodi baru": kode prodi, alamat kunci kampus, alasan) → masa tunggu → **Jalankan** di Tata kelola; **Buat akun admin** untuk prodi itu dan buka **Daftar periksa** (layanan kampus, kunci, akun admin).
23. Tanpa login → `/transparansi` (tautan di halaman depan dan footer verifier): setiap keputusan dengan efeknya, teks alasan dan "alasan cocok dengan hash di chain", waktu, riwayat jeda, dan siapa memegang kunci sekarang. **`lldikti`** melihat isi yang sama di Tata kelola, tanpa tombol.
24. AI (opsional): jalankan `ELISE_AI_PROVIDER=claude-cli corepack pnpm@10 demo` (memakai login `claude` Anda; atau `anthropic` + `ANTHROPIC_API_KEY`). **`admin.ksa`** → Yudisium: unggah SK yang IPK-nya berbeda dari isian → "Pemeriksa dokumen: tidak cocok: IPK" sebelum apa pun dicatat; kirim lagi untuk tetap mencatat, ketidakcocokannya terlihat **`lldikti`** di Status prodi. **`2305110002`** → Asisten: "Kenapa dana saya Diterima kurang?" atau minta draf pengaduan; pertanyaan tentang NIM lain ditolak. **`lldikti`** → Tanya data: "Prodi mana yang datanya berbeda?" → rencana, tabel, ringkasan yang angkanya dicek. Tanpa provider, fitur ini menulis "AI belum dikonfigurasi" dan Tanya data tetap bisa dipilih dari daftar. Ancaman dan mitigasi: [`docs/ai.md`](docs/ai.md).
25. **`2305110002`** → Ijazah: di bawah kotak bagikan, **Unduh ijazah (PDF)** (A4 mendatar, plus transkrip berisi hanya mata kuliah yang dibuka) dan **Cetak** (satu halaman bersih). QR di lembar itu memuat tautan dengan mata kuliah yang sedang dipilih; pindai dan verifier menulis "Ijazah ini asli dan berlaku". **`admin.ksa`** → Ijazah → **Lihat dan cetak** membuka lembar yang sama untuk lulusan prodinya.
26. **`lldikti`** → Audit pembayaran / Status prodi / Beasiswa & bantuan dana, atau **`admin.ksa`** → Pembayaran / Keberatan: **Unduh laporan** → pilih filter → **CSV** (UTF-8 dengan BOM, header dalam bahasa yang dipilih, NIM tetap tersamar pada struk bersih) atau **PDF** (A4 dengan judul, filter, waktu dibuat, sumber data, nomor halaman). Ekspor memakai izin dan token yang sama dengan halamannya.
27. **`2305110003`** → Beasiswa & bantuan dana → **Pengajuan beasiswa**: jendela KIP Kuliah 2025 jalur pengajuan mandiri; tulis pernyataan, lampirkan PDF (opsional), **Ajukan** → Diajukan. **`admin.ksa`** → Pengajuan beasiswa → **Verifikasi aktif** (SIAKAD aktif + laporan Terverifikasi terbaru, dibuktikan ke jaringan) → Diverifikasi kampus. **`puslapdik`** → Beasiswa & bantuan dana → Pengajuan mahasiswa (faset status, pemberi, prodi; unduh berkas) → **Setujui** → Disetujui dan tercatat di batch jendela itu; **Cairkan** dan konfirmasi mahasiswa berjalan seperti batch biasa. Lulusan (mis. Siti) tidak lolos verifikasi kampus dan ditolak dengan alasan.
28. Penjelasan otomatis: setiap usulan di **Tata kelola** dan `/transparansi` punya "Penjelasan otomatis (AI) — rujukan utama tetap data usulan", ditulis sekali dari data usulan yang di-decode saja (alasan pengusul tidak pernah dikirim ke AI; tanpa AI: templat). Di verifier, setiap hasil punya **Jelaskan hasil ini / Explain this result** untuk HR (bahasa Indonesia atau Inggris); hanya hasil pemeriksaan yang dikirim, verifikasinya tetap di browser.
29. API verifikasi untuk pemberi kerja: launcher mencetak kunci "HR demo" dan contoh `curl` ke `POST /v1/verify` (lihat [`services/verify-api`](services/verify-api/README.md), spesifikasi [`docs/api/verify-api.yaml`](docs/api/verify-api.yaml)). **`superadmin`** → API verifikasi: buat kunci (ditampilkan sekali), cabut, lihat jumlah pemakaian; akun pemerintah lain hanya melihat.
30. **`2305110002`** → Riwayat akses data (juga dari Beranda, Ijazah, dan KTM): dua pemeriksaan ijazah Siti dari cerita demo lewat API pemberi kerja, PT Data Nusantara dengan tujuan "Hiring: Junior Data Analyst" dan PT Contoh Logistik tanpa tujuan ("Tujuan tidak disebutkan"), masing-masing dengan waktu, data yang ditampilkan tautannya (nama datanya saja), dan hasilnya. **Tandai** pemeriksaan yang tidak Anda kenali (alasan + catatan opsional) → **`superadmin`** → API verifikasi: kolom "Ditandai mahasiswa" pada kunci itu (jumlah, tanda terakhir, ref kredensial; tanpa nama mahasiswa) → **Cabut**. Pemeriksaan di verifier publik tidak tercatat di mana pun. **`2305110003`** melihat pemeriksaan KTM-nya, bukan milik Siti.
31. Bukti pemegang: buka tautan ijazah Siti di verify.utdi.me (langkah 3) → di bawah hasil, **Confirm the holder / Konfirmasi pemegang** → **Buat permintaan**: kode `ELISE-HC1.…` dan QR, berlaku 5 menit; "Cara pemeriksaan" masih menulis "Pemegang belum dikonfirmasi (hanya tautan)". Pindai QR dengan ponsel (membuka Ijazah Siti di portal dengan permintaan terisi) atau tempel kodenya di **`2305110002`** → Ijazah → **Buktikan Anda pemegangnya** → **Baca permintaan**: "verify.utdi.me (situs web) meminta Anda membuktikan bahwa Anda pemegang ijazah #1" dan batas waktunya → **Tandatangani dan buat jawaban** (kunci dev demo akun #16 bila dompet belum ada di browser; tanda tangan memakai kunci alamat ijazah, tidak ada yang ke server atau chain) → tempel kode jawaban `ELISE-HR1.…` di verifier → **Periksa jawaban**: "Pemegang dikonfirmasi: yang menunjukkan menguasai alamat pemegang". Jawaban yang sama dipakai lagi → "sudah pernah dipakai"; permintaan yang kedaluwarsa atau untuk ijazah lain ditolak portal sebelum ditandatangani. KTM bekerja sama di **KTM saya**. Untuk API pemberi kerja: `POST /v1/holder/challenge` lalu `holderProof` di `POST /v1/verify`; hasilnya terlihat di Riwayat akses data (kolom Pemegang).

Rincian port, kunci dev, isi cerita demo, dan pemecahan masalah ada di [`infra/local/README.md`](infra/local/README.md).

### Konsorsium Besu QBFT

```sh
corepack pnpm@10 besu:up                     # 4 validator QBFT di Docker (Kemdikti, LLDIKTI, PTN, PTS), RPC 127.0.0.1:4730
corepack pnpm@10 demo -- --consortium besu   # demo yang sama, chain konsorsium di Besu (chain publik tetap anvil)
corepack pnpm@10 besu:down                   # hentikan node; chain tetap di volume Docker
```

Launcher menyalakan jaringan sendiri bila belum berjalan dan membiarkannya tetap hidup setelah Ctrl-C. Data launcher untuk run Besu ada di `infra/local/.data/besu/`. Genesis, sumber daya, perbedaan dengan anvil, dan aturan hash blok QBFT yang dipakai bukti storage ijazah ada di [`infra/besu/README.md`](infra/besu/README.md).

### Dompet digital Privy (opsional)

Tanpa konfigurasi, mahasiswa memakai dompet demo di browser. Untuk dompet sungguhan, portal memakai dompet tertanam [Privy](https://privy.io): mahasiswa menekan **Hubungkan dompet**, masuk dengan email, dompetnya dibuat saat itu, lalu didaftarkan ke akun dengan tanda tangan. Semua tanda tangan (refund, dana beasiswa, keberatan, NIK) dibuat di Privy; server ELISE tidak pernah melihat kunci dan hanya butuh **App ID** (publik), bukan App Secret.

1. Di [dasbor Privy](https://dashboard.privy.io), pakai aplikasi yang ada atau (disarankan) buat aplikasi khusus ELISE. Aktifkan login **Email**; dompet tertanam Ethereum boleh tetap "create on login: off" (portal membuatnya saat diminta).
2. Di **Configuration → App settings → Domains → Allowed domains**, tambahkan `http://localhost:4720` dan `http://127.0.0.1:4720` (port portal demo; tambahkan port lain bila launcher memilih port lain), serta domain hosting nanti (mis. `https://elise.example.id`). Tanpa ini modal Privy menolak dimuat dan kartu Dompet digital menampilkan "tidak bisa dimuat di alamat ini"; dengan `ELISE_DEMO=1` mahasiswa masih bisa memilih dompet demo.
3. Jalankan dengan App ID di env:

```sh
PRIVY_APP_ID=<app id> corepack pnpm@10 demo
```

Untuk portal yang dijalankan sendiri, isi `PRIVY_APP_ID` di `apps/web/.env.local` (lihat `.env.example`). `tests/e2e` selalu memakai dompet demo.

### Menjalankan bagian tertentu

```sh
corepack pnpm@10 demo -- --no-web   # tanpa portal
cd apps/web && cp .env.example .env.local && node node_modules/next/dist/bin/next dev   # portal saja, ke service yang sudah jalan (isi .env.local dulu)
```

### Tes

```sh
corepack pnpm@10 verify           # seluruh gerbang kualitas (lihat bagian Kualitas)
corepack pnpm@10 typecheck
corepack pnpm@10 -r test          # unit test semua paket
corepack pnpm@10 test:contracts   # forge test
corepack pnpm@10 test:e2e         # lintas service di anvil sungguhan, termasuk portal dan verifier di Chromium
corepack pnpm@10 test:demo        # smoke test pnpm demo
corepack pnpm@10 test:besu        # smoke test demo di jaringan Besu QBFT sementara (butuh Docker; tidak masuk verify)
ELISE_AI_PROVIDER=claude-cli corepack pnpm@10 ai:eval   # uji adversarial AI dengan model sungguhan (berbayar, di luar verify)
```

### Catatan

- Data dan kunci di demo adalah **simulasi**. Kunci dev adalah akun anvil standar, jadi jangan dipakai di jaringan sungguhan.
- Dokumen kampus disimpan terenkripsi (AES-256-GCM) oleh campus-adapter dengan `FILES_KEY` milik instance itu; `pnpm demo` membuatnya sekali per kampus dan menyimpannya di `services/campus-ks*/files.key` (mode 0600) agar berkas tetap terbaca setelah restart. Di chain hanya sidik jari SHA-256-nya.
- Berkas pendukung pengajuan beasiswa disimpan terenkripsi oleh layanan pemberi dana yang memutuskannya (`FILES_KEY` sendiri, `services/fund-*/files.key`), tidak di kampus dan tidak di chain: pemberi dana yang membacanya, kampus hanya memverifikasi status aktif.
- Setiap service yang punya API (campus-adapter, pddikti-attester, bank-gateway, kip-service, identity-relayer, governance) wajib punya `SERVICE_AUTH_SECRET` sendiri dan hanya menerima token layanan yang ditandatangani dengan secret itu; tanpa secret, service tidak mau start. `pnpm demo` membuat secret acak baru untuk setiap service di setiap run dan memberikannya hanya ke service itu dan ke portal. Permintaan tanpa token dijawab 401.
- Tanpa `PRIVY_APP_ID`, dompet mahasiswa di demo adalah **dompet demo di browser** (kunci dibuat atau, dengan `ELISE_DEMO=1`, diturunkan dari mnemonic dev anvil yang publik, lalu disimpan di penyimpanan browser), berlabel "dompet demo, bukan dompet sungguhan". Server portal hanya menerima alamat dan tanda tangan.
- Ijazah dan KTM baru tertulis "asli dan berlaku/aktif" setelah catatannya terbukti di blok konsorsium yang di-anchor ke Base Sepolia; sebelum itu (bukti belum tersedia, atau terbit setelah anchor terakhir) verifier menulis "Terverifikasi — menunggu anchor". Bukti nilai, kwitansi, dan dokumen belum punya bukti anchor: lolos/gagalnya dibaca dari RPC konsorsium, dan hasilnya menyebut itu.
- RPC konsorsium untuk browser (`<verifier>/rpc` di server) hanya melayani bacaan verifier sendiri, tanpa `eth_getLogs` ([`docs/deployments/public-proxy.md`](docs/deployments/public-proxy.md)).
- Keberatan nilai: hanya kampus yang menanggapi dan menyelesaikan dari portal; eskalasi ke PDDikti belum ada di portal.
- Tata kelola: satu superadmin Kemdikti memegang dewan (1 persetujuan pemerintah, 0 kampus) dan peran guardian, tetapi setiap perubahan tetap usulan publik dengan hash alasan yang baru berlaku setelah masa tunggu (tidak bisa diturunkan di bawah batas `minDelay` yang ditetapkan saat deploy: 7 hari di produksi, 120 detik di demo); `/transparansi` membacanya langsung dari chain. Dewan bisa tumbuh menjadi dewan multipihak (anggota kampus, ambang lebih tinggi) lewat usulannya sendiri.
- Belum ada halaman portal untuk pengelolaan dana oleh pemberi dana selain Puslapdik (Beasiswa Pemprov hanya bisa dilihat; layanannya berjalan, tetapi belum ada akun portal untuk petugasnya).

## Deployment publik

Kontrak chain publik ELISE berjalan di **Base Sepolia** (chain 84532) dan kode sumbernya terverifikasi (Sourcify, `exact_match`). Konsorsium (Besu QBFT) menyimpan kontrak utama; chain publik hanya menerima sidik jari blok konsorsium, sehingga siapa pun bisa memeriksa bahwa riwayatnya tidak ditulis ulang.

| Kontrak                                | Alamat                                       | Explorer                                                                                    |
| -------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| AnchorRegistry                         | `0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1` | [BaseScan](https://sepolia.basescan.org/address/0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1) |
| GovernanceCouncil (dewan chain publik) | `0x2bA3B425b8C7511d8a0e610f7BC93489D553afDD` | [BaseScan](https://sepolia.basescan.org/address/0x2bA3B425b8C7511d8a0e610f7BC93489D553afDD) |

- Dewan adalah satu-satunya admin `AnchorRegistry`; akun deployer sudah melepas semua perannya.
- Dewan berisi satu superadmin (`0xFdc9aab6aaC5C8ec37E617eEf3d48fE9cb0D1DFd`), 1 suara pemerintah, 0 suara kampus, masa tunggu 7 hari.
- Pencatat sidik jari (anchorer): `0x5f480653994f40023760Ca09F1ECF19adDa49DB6`.
- Catatan lengkap: [`docs/deployments/base-sepolia.json`](docs/deployments/base-sepolia.json). Kunci privat tidak pernah disimpan di repo.

Menjalankan demo terhadap Base Sepolia (konsorsium tetap lokal, anvil atau Besu; kunci anchorer hanya lewat env):

```sh
ANCHORER_KEY=<kunci anchorer, dari file env di luar repo> corepack pnpm@10 demo -- --public base-sepolia
ANCHORER_KEY=… corepack pnpm@10 demo -- --consortium besu --public base-sepolia
```

Anchoring-job lalu menulis ke `AnchorRegistry` di atas tiap 300 detik bila konsorsium berubah, dan segera setelah ijazah atau KTM terbit; verifier menampilkan "Tercatat di Base Sepolia pada blok #N" dengan tautan ke BaseScan, dan `/transparansi` menampilkan anchor terakhir. Satu anchor ±0,0000005 ETH; rincian dan batasannya di [`infra/local/README.md`](infra/local/README.md#chain-publik-base-sepolia).

Transaksi anchor sungguhan di Base Sepolia (uji coba 21 November 2026; ijazah dan KTM demo terverifikasi terhadap anchor ini):

| Transaksi                                                                                                                    | Blok Base Sepolia |
| ---------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| [`0x0a558c5c…7408603`](https://sepolia.basescan.org/tx/0x0a558c5c4d3f986d49b50a40538ebcaaabdc113a13ef3061d0839f0ad7408603)   | 61759933          |
| [`0x517d67c5…6425a0e3a`](https://sepolia.basescan.org/tx/0x517d67c59ccf2b95cacfc401a775dc068f25ab99d31a666b00afeee6425a0e3a) | 61760011          |
| [`0x6b96f3a6…b21e958`](https://sepolia.basescan.org/tx/0x6b96f3a6e9ba7a292dea575a4271a21f32f59e08554b1321727eb8514b21e958)   | 61761370          |

Biaya sekitar 0,0000005 ETH per anchor. Anchor uji coba ini berasal dari konsorsium sementara (sampai blok #210); anchor tidak pernah ditimpa, dan run berikutnya otomatis melanjutkan di atas blok itu.

Deploy ulang (kunci dari env, bukan dari file di repo):

```sh
cd contracts
PRIVATE_KEY=<deployer> COUNCIL_GOV=<superadmin> ANCHORER=<anchorer> COUNCIL_DELAY=604800 COUNCIL_MIN_DELAY=604800 \
  forge script script/Deploy.s.sol:DeployPublic --rpc-url https://sepolia.base.org --broadcast --slow
forge verify-contract <alamat> <kontrak> --chain 84532 --verifier sourcify --constructor-args <args>
```

## Kualitas

Satu perintah menjalankan seluruh gerbang kualitas secara berurutan dan berhenti di langkah pertama yang gagal:

```sh
corepack pnpm@10 verify   # biome check, forge fmt --check, typecheck, unit test, forge test, build verifier, build web, test:e2e, test:demo
pnpm lint                 # biome check . (format, impor, lint)
pnpm format               # biome check --write . lalu forge fmt di contracts/
```

CI/CD: setiap push menjalankan gerbang yang sama secara paralel di GitHub Actions (e2e dibagi 4 shard), dan push ke `main` yang lolos CI otomatis di-deploy ke server demo lewat Tailscale SSH dengan `infra/deploy/deploy.sh` (build dulu, restart singkat, rollback otomatis). Rincian dan setup satu kali: [docs/ci-cd.md](docs/ci-cd.md).

- Biome (`biome.json`) memformat dan me-lint TypeScript, CSS, HTML, dan JSON; Solidity diformat `forge fmt` (`[fmt]` di `contracts/foundry.toml`).
- `style/noNonNullAssertion` dimatikan karena `tsconfig` memakai `noUncheckedIndexedAccess`; indeks yang sudah dicek sering tetap perlu `!`.
- Di folder test, `suspicious/noExplicitAny` dimatikan: respons API dan fixture dinamis dibaca langsung tanpa mengetik ulang seluruh bentuknya. Kode di `src/` tetap memakai `unknown` dan pemeriksaan tipe.
- Di `tests/e2e`, `performance/useDomNodeTextContent` dimatikan karena test Playwright sengaja membaca `innerText`, yaitu teks yang benar-benar terlihat pengguna, bukan `textContent`.
- Pengecualian satu baris memakai `biome-ignore` dengan alasan tertulis di tempatnya.
