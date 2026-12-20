# services/governance

**Dijalankan oleh:** Kemdikti
**Kunci yang dipegang:** `SUPERADMIN_KEY`, satu-satunya anggota `GovernanceCouncil` (konsorsium, `requiredGov` 1, `requiredCampus` 0) dan guardian `AcademicAnchor`

Satu superadmin di pemerintah memegang tata kelola, tetapi tidak ada yang berubah diam-diam: setiap perubahan adalah usulan dewan yang tercatat di chain bersama hash alasannya dan baru bisa dijalankan setelah masa tunggu (`COUNCIL_DELAY`: 7 hari di produksi, 120 detik di demo). Kampus yang terdampak dan publik melihatnya lebih dulu di `/transparansi`.

**Tidak boleh:** mengusulkan panggilan bebas (hanya templat di bawah), mengusulkan tanpa alasan, atau menyimpan data pribadi.

## Templat

Didefinisikan di `@elise/chain` (`TEMPLATES`, `templateArgs`, `encodeTemplate`, `decodeCall`), sehingga layanan, portal, dan halaman publik memakai pengkodean yang sama.

| Templat              | Panggilan                                            | Masukan                   |
| -------------------- | ---------------------------------------------------- | ------------------------- |
| `registerProgram`    | `AcademicAnchor.registerProgram(programId, kunci)`   | kode prodi baru, alamat   |
| `rotateIssuer`       | `AcademicAnchor.rotateIssuer(programId, kunciBaru)`  | prodi terdaftar, alamat   |
| `suspendIssuer`      | `AcademicAnchor.rotateIssuer(programId, address(0))` | prodi                     |
| `grantBank`          | `PaymentLedger.grantRole(BANK, alamat)`              | alamat                    |
| `revokeBank`         | `PaymentLedger.revokeRole(BANK, alamat)`             | alamat                    |
| `grantFunder`        | `EducationFund.grantRole(FUNDER, alamat)`            | alamat                    |
| `revokeFunder`       | `EducationFund.revokeRole(FUNDER, alamat)`           | alamat                    |
| `setCardMaxValidity` | `StudentCardRegistry.setMaxValidity(hari × 86400)`   | 30–1460 hari              |
| `unpause`            | `AcademicAnchor.unpause()`                           | -                         |
| `pauseUntil`         | `AcademicAnchor.pauseUntil(sekarang + delay + hari)` | 1–60 hari setelah berlaku |

`registerProgram` ("Daftarkan prodi baru"): kode prodi `KODEKAMPUS/JENJANG-NAMA` (huruf besar, angka, tanda hubung, maksimal 64 karakter; `isProgramCode`) yang belum ada di deployment dan belum terdaftar di chain, plus alamat publik kunci kampus (kunci privatnya dibuat dan dipegang kampus). Di chain hanya `keccak256(kode)`, jadi layanan menyimpan kodenya dan mempublikasikannya di `GET /public/registry` (`programs: [{code, programId}]`); pembaca (`attachReasons`) hanya memakai kode yang hash-nya sama dengan `programId` di chain. Hanya satu usulan pendaftaran terbuka per kode (apa pun kuncinya). Prodi yang sudah terdaftar lewat dewan bisa dipilih di templat `rotateIssuer`/`suspendIssuer` seperti prodi dari deployment. Revert `ProgramExists` dan `UnknownProgram` → 409.

Sebelum mengirim, layanan menolak (409) usulan yang tidak mengubah apa pun (kunci yang sama, peran yang sudah dipegang atau tidak dipegang, kunci yang sudah dibekukan) dan usulan yang sama persis yang masih terbuka.

## Alasan

Alasan wajib (10–2000 karakter, dipangkas, akhir baris dinormalkan). `descriptionHash` usulan = `keccak256` byte UTF-8 alasan (`reasonHash`). Teksnya disimpan **sebelum** usulan dikirim, lalu dipublikasikan di `GET /public/registry`. Jeda darurat (`pause()`) tidak punya argumen alasan, jadi hash alasan ditempel setelah calldata (`dataSuffix`; kontrak mengabaikannya, transaksi menyimpannya); `readGovernance` membacanya kembali dari input transaksi. Siapa pun bisa menghitung ulang hash teks yang dipublikasikan dan membandingkannya dengan chain, sehingga teks yang diubah langsung terlihat tidak cocok.

## Jalur baca publik

Portal tidak mengambil status usulan dari layanan ini. `/transparansi` dan `/pemerintah/tata-kelola` membaca chain langsung (`readGovernance` di `@elise/chain`: event `Proposed`/`Approved`/`Queued`/`Executed`/`Cancelled`, `state()`, `Paused`/`Unpaused`, `RoleGranted`/`RoleRevoked`, `programIssuer`), lalu hanya mengambil teks alasan dari `GET /public/registry` dan meng-hash-nya sendiri. Jadi layanan ini tidak bisa menyembunyikan atau mengubah keputusan; paling jauh ia bisa tidak mempublikasikan alasan, dan itu tampil sebagai "teks alasan belum dipublikasikan".

## Endpoint

| Endpoint                              | Siapa      | Isi                                                                                                                                                                                          |
| ------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                         | terbuka    | alamat superadmin                                                                                                                                                                            |
| `GET /public/registry`                | terbuka    | `{reasons: [{hash, reason, template, createdAt}], pauses: [{tx, hash, reason}], labels, programs: [{code, programId}]}`; tanpa login atau data pribadi                                       |
| `GET /state`                          | pemerintah | semua usulan (di-decode, status dari chain, alasan + cocok/tidak), riwayat jeda, kewenangan                                                                                                  |
| `POST /proposals`                     | superadmin | `{template, program?, newProgram?, account?, days?, reason}` → 201 `{id, tx, descriptionHash, …}`                                                                                            |
| `POST /proposals/:id/approve`         | superadmin | setujui (usulan superadmin sudah disetujui saat diusulkan; dipakai setelah ditahan)                                                                                                          |
| `POST /proposals/:id/revoke-approval` | superadmin | tahan: tarik persetujuan, masa tunggu berhenti; disetujui lagi = masa tunggu baru penuh                                                                                                      |
| `POST /proposals/:id/execute`         | superadmin | jalankan setelah masa tunggu (`NotReady` → 409)                                                                                                                                              |
| `POST /proposals/:id/cancel`          | superadmin | batalkan; usulan tetap tercatat                                                                                                                                                              |
| `POST /pause`                         | superadmin | `{reason}` → jeda darurat seketika (berakhir sendiri setelah `pauseWindow`, cooldown per guardian)                                                                                           |
| `POST /proposals/:id/explanation`     | superadmin | `{text, origin: ai \| templat, callHash}` → penjelasan otomatis usulan, disimpan **sekali** (kedua kali 409); `callHash` harus keccak256(target ‖ data) usulan itu di chain (selain itu 409) |

Superadmin = token `@elise/service-auth` beraudiens `governance` (`GOVERNANCE_AUDIENCE`) dengan peran `pemerintah` dan `perms: ["superadmin"]`, ditandatangani `SERVICE_AUTH_SECRET` layanan ini. Akun pemerintah lain → 403, tanpa token → 401. Revert kontrak dijawab dengan pesan (mis. `AlreadyApproved` → 409, `NotReady` → 409, `GuardianCoolingDown` → 409).

## Penjelasan otomatis

Setelah usulan tercatat, portal meminta `services/ai-assistant` menjelaskan efeknya **hanya dari data usulan yang di-decode** (alasan tidak pernah dikirim) dan menyimpannya di sini lewat `POST /proposals/:id/explanation`. `GET /public/registry` mempublikasikannya sebagai `explanations: [{proposal, callHash, text, origin, createdAt}]`; portal dan `/transparansi` menghitung ulang `callHash` dari usulan di chain (`explanationOf` di `@elise/chain`) dan menampilkannya dengan label "Penjelasan otomatis (AI) — rujukan utama tetap data usulan" (atau "(templat)"). Penjelasan tidak ada di chain; yang dijamin adalah bahwa ia ditulis untuk panggilan usulan itu dan tidak ditulis ulang.

## Yang disimpan

SQLite `governance.db`: teks alasan per hash, alasan jeda per transaksi, penjelasan otomatis per usulan, dan log aksi (jenis, nomor usulan, login portal, transaksi atau galat). Status usulan tidak disimpan; sumbernya chain.

## Env

`SUPERADMIN_KEY`, `RPC_URL`, `CHAIN_ID`, `DEPLOYMENT`, `SERVICE_AUTH_SECRET` (wajib, minimal 32 karakter), opsional `ADDRESS_BOOK` (JSON `{"0x…": "nama lembaga"}`, dipublikasikan bersama alasan), `DATA_DIR` (`.data`), `PORT` (4723), `HOST` (127.0.0.1), `RPC_POLL_MS`.

```sh
corepack pnpm@10 --filter @elise/governance test
```
