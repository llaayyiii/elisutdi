# mocks/bank

Tiruan core banking bank mitra. **Simulasi.** Tidak ada saldo; yang dicatat hanya penyelesaian (settlement) dan mutasi masuk ke rekening mahasiswa.

Setiap penyelesaian mendapat `ref` acak 32 byte. `ref` dikembalikan ke pembayar dan ikut di feed yang dibaca `services/bank-gateway`, yang meneruskannya ke kampus.

| Endpoint                                                                                       | Klien                  | Isi                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /va/payments` `{program, nim, semester, amount, feeType?, golongan?}`                    | mahasiswa (terbuka)    | bayar tagihan virtual account; pembayar `MAHASISWA`, jenis biaya bawaan `UKT`                                                                        |
| `POST /payouts` `{idempotencyKey?, program, nim, semester, ukt, allowance?, golongan?, memo?}` | `puslapdik`, `pemprov` | UKT ke rekening kampus (`PAYMENT`, pembayar `KIP`) dan biaya hidup ke rekening mahasiswa (`TRANSFER`); kunci yang sama mengembalikan hasil yang sama |
| `POST /refunds` `{settlementId, amount?, idempotencyKey?}`                                     | `gateway`              | kembalikan (sebagian) pembayaran ke pembayarnya; satu refund per pembayaran, tidak melebihi jumlahnya                                                |
| `GET /events?after=`                                                                           | `gateway`              | feed penyelesaian berurutan (`PAYMENT`, `TRANSFER`, `REFUND`) lengkap dengan `ref` dan memo                                                          |
| `GET /accounts/students/:nim/statement`                                                        | mahasiswa (terbuka)    | mutasi masuk: jumlah yang dibukukan bank dan jumlah yang benar-benar diterima                                                                        |

Setelah setiap penyelesaian baru, bank mengirim `POST {id}` ke `BANK_WEBHOOK_URL` (bila di-set); gateway lalu membaca `/events`.

## Env

- `BANK_CLIENTS`: kunci per klien, `gateway=…,puslapdik=…,pemprov=…` (header `x-api-key`; `puslapdik` dan `pemprov` adalah pemberi dana). Bila kosong semua endpoint terbuka dengan peringatan (hanya pengembangan lokal).
- `BANK_WEBHOOK_URL`, `DATA_DIR`, `PORT` (4103), `HOST`.
- `BANK_ALLOW_TEST_HOOKS=1`: **khusus uji.** Mengaktifkan `POST /__test/skim {nim, amount}`: mutasi berikutnya ke mahasiswa itu tiba kurang sebesar `amount` (mensimulasikan potongan di tengah jalan), sementara catatan bank tetap jumlah penuh. Tanpa flag ini endpoint tidak ada.

Kode: `createApp(config)`, `createBank(config)`, `configFromEnv()`, `start()`.
