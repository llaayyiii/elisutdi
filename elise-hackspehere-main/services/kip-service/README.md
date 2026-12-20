# services/kip-service

**Dijalankan oleh:** setiap pemberi dana pendidikan, satu instance per pemberi dana: Puslapdik (KIP Kuliah), pemerintah provinsi, yayasan, CSR
**Kunci yang dipegang:** `FUNDER_KEY` milik pemberi dana itu (peran `FUNDER` di `EducationFund`; pemilik dana yang dibuatnya)

`EducationFund` menerima banyak `FUNDER`; masing-masing hanya mengelola dananya sendiri. `pnpm demo` menjalankan dua instance: `PUSLAPDIK` (kunci #7, akun Feeder `PUSLAPDIK`) dan `PEMPROV` (kunci #8, akun Feeder `PEMPROV`). Satu instance bisa memegang banyak dana (`POST /funds`).

**Tidak boleh:** membaca data kampus selain lewat Neo Feeder dan chain; mencairkan dari hasil cek lama; memegang kunci bank, kampus, atau mahasiswa.

## Sumber data

Hanya data yang bisa diakses pemerintah:

1. Neo Feeder dengan akun baca pemberi dana (`FEEDER_USERNAME`, mis. `PUSLAPDIK` atau `PEMPROV`) (`GetListKirimanNilai` untuk semester itu, `GetDetailNilaiPerkuliahanKelas`).
2. `AcademicAnchor`: `status` dan `alignedRoot` per prodi.
3. Laporan yang disepakati = kiriman Feeder yang root-nya (dihitung ulang dengan `buildTree`) sama dengan `alignedRoot`.

## Keputusan

| Hasil     | Alasan                                                                                                                                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LULUS`   | NIM ada di laporan yang disepakati dan prodi Terverifikasi; bukti Merkle record `@DANA`-nya (NIM hash khusus beasiswa, bukan leaf nilai) lolos `verifyRecord` di chain; `EducationFund.authorize` hanya menerima record itu |
| `DITAHAN` | tidak ada di kiriman mana pun semester itu → kemungkinan penerima fiktif                                                                                                                                                    |
| `DITAHAN` | prodi berstatus data berbeda (kampus mengubah data setelah disepakati) atau belum disepakati                                                                                                                                |
| `DITAHAN` | hanya ada di kiriman yang belum disepakati, prodi tidak terdaftar, atau bukti tidak cocok                                                                                                                                   |

## Alur pencairan

1. `POST /funds {code, name}` → `EducationFund.createFund(keccak256(code), keccak256(name))`.
2. `POST /batches {fundId, semester, students: [{nim, wallet, golongan, allowance}]}`: setiap mahasiswa diperiksa sekarang; keputusan, record, dan proof disimpan.
3. `POST /batches/:id/authorize`: untuk setiap `LULUS`, salt baru dan `amountHash = amountCommitment(allowance, salt)` disimpan **dulu**, lalu `authorize(fundId, programId, semester, record, proof, wallet, amountHash)`. Satu otorisasi per dana, semester, dan mahasiswa.
4. `POST /batches/:id/disburse`: tepat sebelum membayar, cek ulang di chain. Prodi tidak lagi Terverifikasi → `cancel(fundId, semester, nimHash, keccak256(alasan))`. Bila root yang disepakati sudah berganti, mahasiswa diperiksa ulang dari Feeder. Lolos → bank diminta membayar UKT sebesar tarif `FeeSchedule.current` (golongan mahasiswa) ke rekening kampus dan biaya hidup ke rekening mahasiswa, dengan kunci idempoten `kip:<fundId>:<semester>:<nim>` (sekali per mahasiswa per semester) dan memo `{fundId, semesterId, nimHash}`.
5. bank-gateway mencatat struk UKT di `PaymentLedger` lalu `EducationFund.settle` dengan struk itu.
6. Mahasiswa mengambil `nimHash`, jumlah, dan salt dari `GET /disbursements/:fundId/:semester/:nim`, lalu menandatangani `Acknowledge` (EIP-712) dengan komitmen jumlah yang benar-benar diterima.

`GET /batches/:id` menampilkan status chain setiap mahasiswa (`AUTHORIZED`, `SETTLED`, `ACKNOWLEDGED`, `DISPUTED`, `CANCELLED`) dan status konfirmasi: `PENDING` setelah dicairkan, `OVERDUE` bila lewat `ACK_DEADLINE_SEC` sejak pencairan tanpa tanda tangan, `ACKNOWLEDGED` bila jumlah sama, `DISPUTED` bila berbeda (misalnya biaya hidup dipotong).

## Pengajuan beasiswa (`src/applications.ts`)

Selain batch dari daftar NIM, pemberi dana bisa membuka **jendela pengajuan** untuk satu dananya dan satu semester laporan, dengan kriteria berupa teks biasa, biaya hidup, dan golongan UKT. Mahasiswa mengajukan sendiri:

1. `POST /windows/:id/applications {statement, document?}`: pernyataan singkat (20–2000 karakter) dan, opsional, satu berkas pendukung (PDF/PNG/JPEG menurut magic bytes, ≤ 2 MB, base64). Berkas **disimpan di layanan ini**, terenkripsi AES-256-GCM dengan `FILES_KEY` (IV baru per berkas; id pengajuan dan SHA-256 berkas ikut diautentikasi), tidak pernah ke chain. Alasannya: berkas itu ditujukan ke pemberi dana yang memutuskan, bukan ke kampus; penyimpanan dokumen kampus mencatat setiap berkas di `DocumentRegistry` dan hanya melayani staf prodi. Satu pengajuan per mahasiswa per jendela. Status `DIAJUKAN`.
2. Admin prodi mahasiswa itu memverifikasi: portal mengambil `GET /enrolment/:nim` dari campus-adapter prodinya (SIAKAD `aktif` + record `@DANA` mahasiswa di laporan Terverifikasi terbaru beserta proof Merkle-nya, logika yang sama dengan KTM), lalu `POST /applications/:id/campus {decision: "verify", semester, record, proof}`. Layanan ini memeriksa record milik NIM pengaju, prodi `SELARAS` untuk semester itu, dan `verifyRecord` di `AcademicAnchor`. Status `DIVERIFIKASI_KAMPUS`. Atau `{decision: "reject", reason}` → `DITOLAK` oleh kampus.
3. Pemberi dana menyetujui (`POST /applications/:id/approve {wallet}`, dompet dari akun mahasiswa di portal): mahasiswa diperiksa ulang **persis seperti baris batch** (laporan yang disepakati lewat Neo Feeder + chain untuk semester jendela, dompet wajib), ditambahkan ke batch jendela itu (dibuat saat persetujuan pertama), lalu langsung `EducationFund.authorize`. Status `DISETUJUI`; pencairan (`POST /batches/:id/disburse`) dan konfirmasi mahasiswa sama dengan batch biasa. Atau `POST /applications/:id/reject {reason}` → `DITOLAK` oleh pemberi dana. Gagal cek data → tetap `DIVERIFIKASI_KAMPUS` dengan alasannya di `error`.

Yang tercatat di chain sama dengan batch biasa (otorisasi dengan record + proof, komitmen jumlah); pernyataan, berkas, dan status pengajuan hanya di `applications.db` layanan ini.

## Endpoint

| Endpoint                                                                                                                            | Isi                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                                                                                                                       | alamat kunci pemberi dana                                                                                                                                                 |
| `POST /check` `{semester, nims}`                                                                                                    | keputusan saja, tanpa menyimpan                                                                                                                                           |
| `POST /funds` `{code, name}` / `GET /funds`                                                                                         | buat / daftar dana                                                                                                                                                        |
| `POST /batches`                                                                                                                     | periksa satu batch                                                                                                                                                        |
| `GET /batches/:id`                                                                                                                  | keputusan, status lokal, status chain, konfirmasi, struk UKT                                                                                                              |
| `POST /batches/:id/authorize`                                                                                                       | otorisasi semua yang `LULUS`                                                                                                                                              |
| `POST /batches/:id/disburse`                                                                                                        | cek ulang, batalkan atau minta bank membayar                                                                                                                              |
| `GET /disbursements/:fundId/:semester/:nim`                                                                                         | data yang dibutuhkan mahasiswa untuk menandatangani                                                                                                                       |
| `GET /batches`                                                                                                                      | semua batch (terbaru dulu) dengan dana dan jumlah baris per status                                                                                                        |
| `GET /disbursements?nim=`                                                                                                           | semua pencairan seorang mahasiswa yang sudah sampai di chain: komitmen, salt, salt NIM (untuk bukti penerimaan), dompet penerima, transfer bank, status dan konfirmasi    |
| `GET /windows` / `POST /windows` `{fundId, semester, title, criteria, allowance, golongan?, closesAt?}` / `POST /windows/:id/close` | jendela pengajuan (pemerintah: semua dengan jumlah per status; lainnya: yang masih dibuka) / buka / tutup                                                                 |
| `POST /windows/:id/applications` `{statement, document?: {name, base64}}`                                                           | mahasiswa mengajukan                                                                                                                                                      |
| `GET /applications?window=`                                                                                                         | pengajuan: milik mahasiswa itu, prodi staf kampus itu (tanpa pernyataan dan berkas), atau semua untuk pemerintah                                                          |
| `GET /applications/:id/document`                                                                                                    | berkas pendukung yang didekripsi: pengaju dan pemerintah saja (staf kampus dan lainnya 404)                                                                               |
| `POST /applications/:id/campus` `{decision, semester?, record?, proof?, reason?}`                                                   | verifikasi atau penolakan oleh admin prodi pengaju                                                                                                                        |
| `POST /applications/:id/approve` `{wallet}` / `POST /applications/:id/reject` `{reason}`                                            | keputusan pemberi dana                                                                                                                                                    |
| `POST /disbursements/:fundId/:semester/:nim/acknowledge` `{receivedHash, signature}`                                                | meneruskan tanda tangan `Acknowledge` (EIP-712) dari dompet mahasiswa di browser; service hanya membayar gas, kontrak memeriksa penanda tangan dan membandingkan komitmen |

## Autentikasi

Semua endpoint kecuali `GET /health` wajib membawa `Authorization: Bearer <token>` dari `@elise/service-auth` (JWT HS256 berumur pendek, audiens `kip-service`), ditandatangani dengan `SERVICE_AUTH_SECRET` milik service ini. Token tidak ada, rusak, kedaluwarsa, atau untuk layanan lain → 401.

Semua endpoint hanya untuk peran `pemerintah` (pemberi dana). Pengecualian untuk `mahasiswa` dengan NIM itu sendiri: `GET /disbursements/:fundId/:semester/:nim`, `GET /disbursements` (miliknya), dan `POST …/acknowledge` (hanya mahasiswa, bukan pemerintah). Peran lain → 403.

Rute `/windows` dan `/applications` menerima token peran apa pun lalu memutuskan sendiri: membuka/menutup jendela, menyetujui, dan menolak hanya `pemerintah`; mengajukan hanya `mahasiswa` (NIM dan prodi dari tokennya); verifikasi kampus hanya `admin` dengan prodi yang sama dengan pengaju; daftar dan berkas sesuai kolom di atas.

Mahasiswa yang lolos cek tetapi belum mendaftarkan dompet ditahan dengan alasannya (dana tidak bisa diotorisasi tanpa alamat penerima).

## Env

`FUNDER_KEY`, `FEEDER_URL`, `FEEDER_PASSWORD` (`FEEDER_USERNAME` bawaan `PUSLAPDIK`), `BANK_URL`, `RPC_URL`, `CHAIN_ID`, `DEPLOYMENT`, `SERVICE_AUTH_SECRET` (wajib, minimal 32 karakter, khusus service ini; tanpa itu service tidak mau start), opsional `FILES_KEY` (minimal 32 byte, tetap antar-start; kunci enkripsi berkas pendukung pengajuan; tanpa itu pengajuan dengan berkas ditolak 503), `BANK_API_KEY`, `ACK_DEADLINE_SEC` (30 hari), `DATA_DIR` (`.data`), `PORT` (4140), `HOST` (127.0.0.1), `RPC_POLL_MS`.

Alamat `FUNDER_KEY` harus diberi peran `FUNDER` saat deploy (`FUNDERS=0x…` di `Deploy.s.sol`) atau lewat dewan.

## Kode

`createApp(config)`, `createKip(config)`, `configFromEnv()`, `start()`. Keputusan murni ada di `src/eligibility.ts` (`decide`, `acknowledgement`). Pengajuan beasiswa di `src/applications.ts` (`createApplications` dengan operasi chain yang disuntikkan, sehingga alurnya diuji tanpa chain), enkripsi berkas di `src/files.ts`.
