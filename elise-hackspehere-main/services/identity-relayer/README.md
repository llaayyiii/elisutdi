# services/identity-relayer

**Dijalankan oleh:** operator identitas (mis. INA Digital)
**Kunci yang dipegang:** `RELAYER_KEY`, hanya untuk membayar gas; tidak punya peran di kontrak mana pun

Mahasiswa mengikat NIK ke DID-nya (`did:ethr:<alamat dompet>`). Dompet mahasiswa menandatangani EIP-712 `SetAttribute` di browser; relayer memeriksa NIK ke Dukcapil lalu meneruskan tanda tangan itu ke `EthereumDIDRegistry.setAttributeSigned`. Kontrak memeriksa tanda tangan sendiri, jadi relayer tidak bisa membuat atau mengubah pengikatan.

**Tidak boleh:** membuat tanda tangan atas nama mahasiswa; menyimpan atau mencatat NIK, salt, nama, atau tanggal lahir.

## Yang masuk chain

Atribut `elise/nikHash` (bytes32 `NIK_ATTRIBUTE`) dengan nilai **komitmen** `nikCommitment(nik, salt) = keccak256(abi.encode("ELISE/nik/v1", nik, salt))` dari `@elise/hashing`, berlaku `NIK_VALIDITY_SEC` (10 tahun). Salt 32 byte acak dibuat di browser mahasiswa dan tetap di sana (paket identitas): tanpa salt komitmen tidak bisa dicocokkan ke NIK mana pun, karena NIK sendiri terlalu mudah ditebak. Fixture `contracts/test/fixtures/did.json` menguji encoding komitmen dan kedua tanda tangan (`SetAttribute`, `RevokeAttribute`) terhadap kontrak.

## Alur pengikatan (`POST /bindings`)

Body `{identity, nik, name, birthDate, salt, signature}`; portal mengisi `identity` dengan dompet terdaftar akun dan `name` dari akun, bukan dari formulir.

1. Hanya satu pengikatan aktif per mahasiswa dan per dompet (409).
2. Paling banyak `MAX_FAILED_CHECKS` (5) jawaban "tidak cocok" per mahasiswa per 24 jam (429), supaya relayer tidak menjadi alat menebak NIK.
3. Relayer menghitung ulang komitmen dari `nik` + `salt`, membaca `identityOwner` dan `nonce` dari registry, lalu memulihkan penanda tangan `SetAttribute`. Bukan pemilik DID, atau data yang ditandatangani lain → **400**, tanpa bertanya ke Dukcapil.
4. Dukcapil (`POST /verifikasi`, kunci klien sendiri): tidak cocok → **422** (tanpa menyebut kolom mana), dicatat hanya NIM dan waktunya.
5. Cocok → baris `relaying` disimpan (NIM, prodi, dompet, komitmen), `setAttributeSigned` dikirim, lalu `active` + hash transaksi.

## Endpoint

| Endpoint                                        | Siapa           | Isi                                                                                                                                                                                                                           |
| ----------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                                   | terbuka         | alamat kunci relayer                                                                                                                                                                                                          |
| `POST /bindings`                                | mahasiswa       | ikat NIK (di atas)                                                                                                                                                                                                            |
| `POST /bindings/revoke` `{identity, signature}` | mahasiswa       | `RevokeAttribute` atas komitmen pengikatan aktif, ditandatangani pemilik DID → `revokeAttributeSigned` (chain mencatat `validTo = 0`)                                                                                         |
| `GET /bindings/me`                              | mahasiswa       | pengikatan miliknya (dompet, DID, komitmen, status, transaksi); tanpa NIK                                                                                                                                                     |
| `GET /did/:address`                             | semua token sah | dokumen DID dari event registry (ditelusuri lewat `changed` → `previousChange` seperti resolver did:ethr): pemilik, nonce berikutnya, atribut beserta status aktif dan apakah diteruskan relayer ini (= sudah dicek Dukcapil) |
| `GET /stats`                                    | pemerintah      | per prodi: jumlah mahasiswa dengan pengikatan aktif dan jumlah yang dicabut; tanpa NIM, NIK, atau dompet                                                                                                                      |

Semua endpoint kecuali `GET /health` wajib membawa token dari `@elise/service-auth` dengan audiens `identity-relayer` (`IDENTITY_AUDIENCE`), ditandatangani `SERVICE_AUTH_SECRET` milik service ini. Galat dijawab dengan pesannya sendiri; isi permintaan tidak pernah dicatat.

## Yang disimpan

SQLite `identity.db`: per pengikatan NIM, prodi, dompet, komitmen (sudah publik di chain), status, dan transaksi; per jawaban "tidak cocok" hanya NIM dan waktu. Tes `test/relayer.test.ts` memeriksa byte file database tidak memuat NIK, salt, nama, atau tanggal lahir, dan tidak ada yang tercetak ke log.

## Env

`RELAYER_KEY`, `RPC_URL`, `CHAIN_ID`, `DEPLOYMENT`, `DUKCAPIL_URL`, `DUKCAPIL_API_KEY`, `SERVICE_AUTH_SECRET` (wajib, minimal 32 karakter), opsional `MAX_FAILED_CHECKS` (5), `DATA_DIR` (`.data`), `PORT` (4722), `HOST` (127.0.0.1), `RPC_POLL_MS`.

## Kode

`createApp(config, deps?)`, `createRelayer(config, deps?)`, `configFromEnv()`, `start()`. `deps.registry` dan `deps.fetch` untuk tes tanpa chain; `src/registry.ts` adalah akses `EthereumDIDRegistry` lewat `@elise/chain`.

```sh
corepack pnpm@10 --filter @elise/identity-relayer test
```
