# services/bank-gateway

**Dijalankan oleh:** Bank mitra
**Kunci yang dipegang:** `BANK_KEY` (peran `BANK` di `PaymentLedger` dan `EducationFund`)

**Tidak boleh:** mengirim data pembayar ke chain (hanya hash struk ber-salt dan komitmen jumlah); memegang kunci kampus, PDDikti, Puslapdik, atau mahasiswa; menahan pembayaran karena tanda peringatan.

## Alur

Gateway membaca feed penyelesaian dari core banking (`GET /events`, kunci klien `BANK_API_KEY`). Core banking mengirim ping ke `POST /bank/events` setiap ada penyelesaian baru; ping hanya memicu pembacaan feed, dan loop `POLL_MS` menjadi cadangan.

Satu putaran (`sync`), berurutan dan satu per satu sehingga nonce tidak bentrok:

1. **Simpan dulu.** Setiap penyelesaian baru disimpan bersama `receiptHash` v2 (`ELISE/payment/v2`: prodi, NIM, semester, pembayar, jenis biaya, jumlah, waktu, `ref` 32 byte dari bank) dan kursor feed maju dalam transaksi yang sama.
2. **Periksa** (tanda off-chain, tidak memblokir):
   - jumlah dibandingkan `FeeSchedule.current(prodi, tahun akademik, jenis biaya, golongan)`; tahun akademik = `floor(semester / 10)` (20251 → 2025). Beda → `TARIF_TIDAK_SESUAI` (tarif dan jumlah yang ditagih), belum ada tarif → `TARIF_BELUM_TERBIT`.
   - biaya yang sama untuk mahasiswa dan semester yang sama dibayar lebih dari sekali dan belum direfund (misalnya oleh mahasiswa dan oleh KIP) → `BAYAR_GANDA` di semua struk yang terlibat.
3. **Catat** dengan `PaymentLedger.settle(programId, receipt, feeType)`. `AlreadyRecorded` dianggap selesai bila chain memang sudah mencatat sisi bank; revert lain → `failed`; RPC tidak terjangkau → diulang di putaran berikutnya.
4. **Refund** yang sudah diproses bank dicatat dengan `recordRefund(programId, receipt, refundReceipt, recipient, amountHash)`.
5. **Pencairan dana pendidikan.** Payout dari Puslapdik membawa memo `{fundId, semesterId, nimHash}`; setelah struk UKT-nya tercatat, gateway memanggil `EducationFund.settle(fundId, semesterId, nimHash, receipt)` dengan struk itu (satu struk untuk satu pencairan).
6. **Beri tahu kampus**: `POST <kampus>/payments/notify {receipt, record, golongan}` dengan tanda tangan HMAC-SHA256 di `x-elise-signature`. Kampus menghitung ulang hash lalu membukukan dengan kuncinya sendiri. Kampus yang tidak menjawab dicoba lagi di putaran berikutnya.

`ref` diberikan bank ke pembayar (respons pembayaran) dan ke kampus (notifikasi). Tanpa `ref`, hash struk di chain tidak bisa ditebak dari NIM dan jumlah.

### Refund

`POST /refunds {receipt, recipient, amount?}`: `recipient` = dompet yang didaftarkan mahasiswa di akunnya (portal mengisinya dari akun; pendaftaran dompet memerlukan tanda tangan dari dompet itu), `amount` bawaan = jumlah pembayaran. Gateway membuat salt dan menyimpannya **sebelum** meminta core banking mengembalikan dana (kunci idempoten `refund:<receipt>`). Saat penyelesaian refund muncul di feed: `refundReceipt` = `receiptHash` penyelesaian refund, `amountHash = amountCommitment(jumlah, salt)`, lalu `recordRefund`.

Salt diserahkan ke penerima lewat `GET /refunds/:receipt`. Penerima menandatangani `ConfirmRefund` (EIP-712) dengan komitmen jumlah yang benar-benar diterima: sama → `REFUND_CONFIRMED`, berbeda → `REFUND_DISPUTED`.

## Endpoint

| Endpoint                                                     | Isi                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                                                | alamat kunci bank                                                                                                                                                                                                                                                                                     |
| `POST /bank/events`                                          | ping dari core banking; memicu `sync` di latar (202)                                                                                                                                                                                                                                                  |
| `POST /sync`                                                 | jalankan satu putaran sekarang dan tunggu selesai                                                                                                                                                                                                                                                     |
| `GET /settlements?program=&nim=`                             | penyelesaian yang dibaca dari bank beserta status chain, status notifikasi kampus, status pencairan dana, dan tanda (tanpa `ref`)                                                                                                                                                                     |
| `GET /flags?program=`                                        | semua tanda `TARIF_TIDAK_SESUAI`, `TARIF_BELUM_TERBIT`, `BAYAR_GANDA`                                                                                                                                                                                                                                 |
| `POST /refunds` `{receipt, recipient, amount?}`              | refund pembayaran yang sudah tercatat                                                                                                                                                                                                                                                                 |
| `GET /refunds/:receipt`                                      | refund: `refundReceipt`, jumlah, salt, `amountHash`, status lokal dan status chain                                                                                                                                                                                                                    |
| `GET /refunds?program=&nim=`                                 | daftar refund (terbaru dulu) dengan status chain; `salt` hanya untuk mahasiswa penerimanya                                                                                                                                                                                                            |
| `POST /refunds/:receipt/confirm` `{receivedHash, signature}` | meneruskan tanda tangan `ConfirmRefund` (EIP-712) yang dibuat dompet mahasiswa di browser; gateway hanya membayar gas, kontrak yang memeriksa penanda tangan. Tanda tangan dari dompet lain ditolak 400 sebelum dikirim                                                                               |
| `GET /receipts/:receipt`                                     | bahan kwitansi satu pembayaran: record yang di-hash (termasuk `ref`), status chain (`bankAt`, `campusAt`), refund beserta record penyelesaian refund dan salt jumlah. Untuk `pemerintah`, pembayaran bersih (dicatat dua pihak, tanpa tanda, tanpa refund) dikembalikan tanpa NIM dan salt            |
| `GET /audit?program=`                                        | audit lintas prodi: setiap struk di `PaymentLedger` (chain sebagai acuan) digabung dengan data bank: status (`COCOK`, `TIDAK DICATAT KAMPUS`, `TANPA KONFIRMASI BANK`), tanda, bayar ganda yang belum direfund, refund dan statusnya, dana yang membayar (`fundId`); NIM disamarkan pada baris bersih |

## Autentikasi

Semua endpoint kecuali `GET /health` dan `POST /bank/events` (ping tanpa isi; pembacaan feed-nya sendiri memakai kunci klien bank) wajib membawa `Authorization: Bearer <token>` dari `@elise/service-auth` (JWT HS256 berumur pendek, audiens `bank-gateway`), ditandatangani dengan `SERVICE_AUTH_SECRET` milik gateway ini. Token tidak ada, rusak, kedaluwarsa, atau untuk layanan lain → 401; peran/prodi/NIM tidak cocok → 403.

| Endpoint                                          | Boleh                                                                                    |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `POST /sync`                                      | `pemerintah`, `admin` kampus                                                             |
| `GET /settlements`                                | `pemerintah` (semua); `admin`/`dosen` hanya prodinya; `mahasiswa` hanya miliknya sendiri |
| `GET /flags`                                      | `pemerintah` (semua); `admin`/`dosen` hanya prodinya                                     |
| `POST /refunds`                                   | `pemerintah`, atau `admin` prodi pembayaran itu                                          |
| `GET /refunds/:receipt`, `GET /receipts/:receipt` | `pemerintah`, `admin`/`dosen` prodi pembayaran itu, atau `mahasiswa` yang membayar       |
| `GET /refunds`                                    | sama dengan `GET /settlements`                                                           |
| `POST /refunds/:receipt/confirm`                  | hanya `mahasiswa` yang membayar                                                          |
| `GET /audit`                                      | `pemerintah`                                                                             |

Notifikasi ke kampus (`POST <kampus>/payments/notify`) tetap memakai HMAC `x-elise-signature`, bukan token layanan.

## Env

`BANK_KEY`, `BANK_URL`, `RPC_URL`, `CHAIN_ID`, `DEPLOYMENT` (path `consortium-<chainId>.json`), `SERVICE_AUTH_SECRET` (wajib, minimal 32 karakter, khusus gateway ini; tanpa itu service tidak mau start), opsional `BANK_API_KEY`, `CAMPUS_URLS` (`KODE_PRODI=url,…`), `CAMPUS_CALLBACK_SECRETS` (`KODE_PRODI=secret,…`), `DATA_DIR` (`.data`), `PORT` (4130), `HOST` (127.0.0.1), `POLL_MS` (5000, 0 = mati), `RPC_POLL_MS`.

## Kode

`createApp(config)`, `createGateway(config)`, `configFromEnv()`, `start()`. Pemeriksaan murni ada di `src/checks.ts` (`tariffFlag`, `doubleCharged`, `academicYearOf`).
