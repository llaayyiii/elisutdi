# services/verify-api

**Dijalankan oleh:** Kemdikti (operator ELISE)
**Kunci yang dipegang:** tidak ada kunci chain. Hanya `SERVICE_AUTH_SECRET` (dibagi dengan portal untuk mengelola kunci API).

## Bahasa Indonesia

API verifikasi untuk pemberi kerja: sistem HR dan portal CPNS memeriksa ijazah, bukti nilai, KTM digital, dan kwitansi ELISE tanpa membuka halaman verifier. Keputusannya sama dengan verifier publik (`apps/verifier`): paket didekode, chain konsorsium dibaca, catatannya (ijazah, KTM, laporan nilai, pembayaran/refund/pencairan dana) dibuktikan dengan `eth_getProof` terhadap blok yang di-anchor ke chain publik (`@elise/stateproof`) dan, bila ditulis setelah anchor terakhir, terhadap blok terbaru yang ditandatangani kuorum validator QBFT yang dipatok; lalu `@elise/credentials` memutuskan.

- **Kunci API** dibuat superadmin Kemdikti di portal (**Pemerintah → API verifikasi**): satu kunci per pemberi kerja atau sistem, ditampilkan **sekali**, disimpan hanya sebagai SHA-256, bisa dicabut kapan saja (sesudahnya 401). Akun pemerintah lain melihat daftar kunci dan jumlah pemakaiannya.
- **Batas:** 120 bukti per menit per kunci (`VERIFY_RATE_LIMIT`); batch berisi n bukti dihitung n. Lewat batas → **429** dengan `Retry-After`.
- **Log permintaan:** kunci, waktu, endpoint, jumlah bukti, status HTTP, dan hasil per jenis (`ijazah:valid`, `ktm:dicabut`). **Isi paket, tautan, dan fragmen tidak pernah dicatat**, juga nama atau NIM di dalamnya.
- **Tujuan (`purpose`):** opsional di `/v1/verify` dan `/v1/verify/batch`, teks ≤ 120 karakter (dirapikan, karakter kontrol dibuang; lebih panjang → 400). Ditampilkan ke mahasiswa pemilik kredensial; tanpa tujuan tertulis "Tujuan tidak disebutkan".
- **Riwayat akses data (log akses):** setiap ijazah atau KTM yang diperiksa dicatat satu kali per permintaan: `credentialRef` = HMAC-SHA256(rahasia server, id kredensial kanonik: jenis, chain, kontrak, nomor token/kartu), id dan nama organisasi kunci, endpoint, waktu, hasil, `purpose`, dan **nama** data yang dibuka tautan (`name`, `degree`, `gpa`, `courses`, … ; KTM: `name`, `photo`, `nim`, `email`, …), tidak pernah isinya. Paket yang tidak terbaca dan kredensial yang tidak ada tidak dicatat per kredensial. Catatan lebih tua dari 365 hari dihapus (`ACCESS_RETENTION_DAYS`).
- **Portal untuk mahasiswa:** portal mengirim id ijazah dan KTM milik mahasiswa yang login (dibaca dari kampus dengan token mahasiswa itu); layanan menghitung HMAC-nya dan mengembalikan catatan yang cocok saja. Mahasiswa bisa **menandai** catatan (`not-applied`, `purpose-mismatch`, `other` + catatan ≤ 200 karakter); superadmin melihat jumlah dan tanda terakhir per kunci (dengan ref kredensial pendek, tanpa mahasiswa) di `GET /admin/keys`, lalu bisa mencabut kuncinya.
- **Bukti pemegang:** tautan saja bisa ditunjukkan siapa pun yang memilikinya. `POST /v1/holder/challenge` (kunci API) memeriksa paket ijazah/KTM dan mengembalikan permintaan (kode `ELISE-HC1.…` + typed data EIP-712, berlaku 5 menit) yang menyebut alamat pemegang yang terbukti di chain. Mahasiswa menandatanganinya di portal (**Buktikan saya pemegangnya**) dengan kunci alamat kredensial itu dan memberikan kode jawaban (`ELISE-HR1.…`). Kirim keduanya sebagai `holderProof: {challenge, signature}` di `POST /v1/verify`; jawabannya punya `holder: {confirmed, code, reason, en}`. Tanpa penyimpanan nonce: permintaan diberi tag HMAC-SHA256 (rahasia turunan dari rahasia log akses ‖ id kunci API), jadi hanya berlaku untuk kunci yang memintanya; jawaban yang sudah diterima ditolak lagi sampai kedaluwarsa (`replayed`, di memori satu instance). Bukti nilai dan kwitansi tidak terikat ke pemegang (`notApplicable` / `holder: null`). Hasilnya dicatat di log akses (`holderConfirmed`: ya / tidak / hanya tautan) dan terlihat oleh mahasiswa.
- Spesifikasi: [`docs/api/verify-api.yaml`](../../docs/api/verify-api.yaml) (juga di `GET /openapi.yaml`).

| Endpoint                        | Siapa              | Isi                                                                                |
| ------------------------------- | ------------------ | ---------------------------------------------------------------------------------- |
| `POST /v1/verify`               | kunci API          | `{"package", "purpose"?, "holderProof"?}` → `{checkedAt, result, holder}`          |
| `POST /v1/holder/challenge`     | kunci API          | `{"package": "<tautan ijazah/KTM>"}` → `{challenge, holder, expiresAt, typedData}` |
| `POST /v1/verify/batch`         | kunci API          | `{"packages": [...]}` (1–100) → `{results: [{index, result \| error}]}`            |
| `GET /admin/keys`               | portal, pemerintah | kunci dan pemakaiannya (tanpa kuncinya)                                            |
| `POST /admin/keys`              | portal, superadmin | `{label}` → kunci baru (sekali)                                                    |
| `POST /admin/keys/:id/revoke`   | portal, superadmin | cabut                                                                              |
| `GET /admin/requests`           | portal, pemerintah | log permintaan tanpa isi paket                                                     |
| `POST /access/entries`          | portal, mahasiswa  | `{credentials: [{kind: "ijazah" \| "ktm", id}]}` → `{retentionDays, entries}`      |
| `POST /access/entries/:id/flag` | portal, mahasiswa  | `{credentials, reason, note?}` → catatan bertanda (404 bukan miliknya, 409 sudah)  |
| `GET /health`, `/openapi.yaml`  | terbuka            |                                                                                    |

`result.valid` = tidak ada pemeriksaan yang gagal. Baca juga `result.provisional` untuk semua jenis: `true` berarti lolos menurut RPC konsorsium tetapi catatannya belum terbukti di blok yang di-anchor ke chain publik (status `MENUNGGU_ANCHOR` / "Terverifikasi — menunggu anchor" / "Verified — awaiting anchor"); periksa lagi setelah anchor berikutnya sebelum menjadikannya satu-satunya dasar. `result.assurance` menyebut dasar jawabannya: `anchored` (terbukti di blok yang di-anchor), `sealed` (ditulis setelah anchor terakhir, terbukti di blok yang ditandatangani ≥ 2/3 validator yang dipatok; tetap `provisional`), atau `consortium` (RPC konsorsium saja). `result.proof` memuat blok, hasil pemeriksaan segel (`seal`: `sealed` dengan nama penanda tangan, `insufficient`, `notApplicable` di anvil, `unpinned`), dan alasan bila bukti tidak tersedia. Outcome `invalid` (nilai, kwitansi) berarti blok yang di-anchor bertentangan dengan jawaban RPC. `result.outcome` dan `result.status` (`{code, label, en}`, mis. `DICABUT` / "Dicabut" / "Revoked") menjelaskan hasilnya, `result.checks` setiap pemeriksaan. Nama, gelar, dan IPK ijazah (`subject`) serta nilai (`record`) hanya dikembalikan bila isi yang ditandatangani terbukti.

### Contoh

```sh
KEY=elise_vk_…   # dari portal, atau yang dicetak `pnpm demo` untuk "HR demo"
curl -s -X POST http://127.0.0.1:4727/v1/verify \
  -H "Authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"package": "http://127.0.0.1:4700/ijazah/#…", "purpose": "Hiring: Junior Data Analyst"}'

curl -s -X POST http://127.0.0.1:4727/v1/verify/batch \
  -H "Authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"packages": ["http://127.0.0.1:4700/ijazah/#…", "http://127.0.0.1:4700/ktm/#…"]}'

# bukti pemegang: minta kode, mahasiswa menjawab di portal, kirim keduanya
curl -s -X POST http://127.0.0.1:4727/v1/holder/challenge \
  -H "Authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"package": "http://127.0.0.1:4700/ijazah/#…"}'          # → {"challenge": "ELISE-HC1.…", "expiresAt": "…", …}
curl -s -X POST http://127.0.0.1:4727/v1/verify \
  -H "Authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"package": "http://127.0.0.1:4700/ijazah/#…", "holderProof": {"challenge": "ELISE-HC1.…", "signature": "ELISE-HR1.…"}}'
# → {…, "holder": {"confirmed": true, "code": "confirmed", "en": "Holder confirmed: the person presenting controls the holder address", …}}
```

## English

Employer verification API: HR systems and civil-service (CPNS) portals check ELISE diplomas, grade proofs, digital student cards (KTM) and receipts without opening the verifier page. The decisions are the public verifier's: the package is decoded, the consortium chain read, the record (diploma, KTM, grade report, payment / refund / fund disbursement) proven against the block anchored on the public chain (or, when newer, a block the pinned validators sealed), and `@elise/credentials` decides.

- **API keys** are issued by the Kemdikti superadmin in the portal (**Pemerintah → API verifikasi**), one per employer or system, shown **once**, stored only as SHA-256, revocable at any time (then 401).
- **Rate limit:** 120 packages per minute per key (a batch of n costs n); over it → **429** with `Retry-After`.
- **Request log:** key, time, endpoint, package count, HTTP status, `kind:outcome`. **Package contents, links and fragments are never logged.**
- **Purpose:** optional `purpose` on both verify endpoints (text ≤ 120 characters, trimmed, control characters stripped; longer → 400), shown to the credential's holder. Without it the holder sees "Purpose not stated".
- **Who checked my data:** each diploma or KTM checked is logged once per request as `credentialRef` = HMAC-SHA256(server secret, canonical credential id) with the key's organisation, endpoint, time, outcome, `purpose` and the **names** of the fields the link revealed (never values). Unreadable packages and credentials that don't exist are not logged per credential. Entries older than 365 days are deleted. The portal asks with the signed-in student's own credential ids only (`POST /access/entries`); the student can flag an entry (`POST /access/entries/:id/flag`), and the superadmin sees flag counts and the latest flag per key in `GET /admin/keys`, never the student.
- **Result:** `valid` = no check failed. For every kind, `provisional: true` means the record passed against the consortium RPC but is not yet proven at the block anchored on the public chain (status `MENUNGGU_ANCHOR` / "Verified — awaiting anchor"); check again after the next anchor before relying on it alone. `assurance` says what the answer rests on: `anchored`, `sealed` (written after the last anchor, proven at a block ≥ 2/3 of the pinned validators signed; still provisional) or `consortium`. `proof` gives the blocks and the seal check; outcome `invalid` means the anchored block contradicts the RPC.
- **Holder proof:** a link alone is a bearer token. `POST /v1/holder/challenge` checks a diploma or KTM package and returns a challenge (`ELISE-HC1.…` code + EIP-712 typed data, valid 5 minutes) naming the holder address proven on-chain. The student signs it in the portal (**Prove I'm the holder**) with the key of that credential's address and hands back an answer code (`ELISE-HR1.…`). Send both as `holderProof: {challenge, signature}` to `POST /v1/verify`; the response gains `holder: {confirmed, code, reason, en}`. Stateless: the challenge carries an HMAC tag bound to the API key that asked for it; an accepted answer is refused again until it expires (`replayed`, in memory per instance). Grade proofs and receipts are not tied to a holder. The access log records `holderConfirmed` for the student.
- Spec: [`docs/api/verify-api.yaml`](../../docs/api/verify-api.yaml) (also `GET /openapi.yaml`).

```sh
curl -s -X POST http://127.0.0.1:4727/v1/verify \
  -H "Authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"package": "<verifier link or fragment>"}'
# → {"checkedAt": "…", "result": {"kind": "ktm", "valid": false, "provisional": false, "assurance": "anchored",
#     "proof": {"anchored": {"state": "proven", "blockNumber": "412", "seal": {"state": "sealed", "total": 4, ...}}, "sealed": null}, "outcome": "dicabut",
#     "status": {"code": "DICABUT", "label": "Dicabut", "en": "Revoked"}, "checks": [...], ...}}
```

## Env

| Variabel                                                 | Isi                                                                                                                                                                                                                         |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RPC_URL`, `CHAIN_ID`, `DEPLOYMENT`                      | chain konsorsium dan `consortium-<id>.json`                                                                                                                                                                                 |
| `PUBLIC_RPC_URL`, `PUBLIC_CHAIN_ID`, `PUBLIC_DEPLOYMENT` | chain publik dan `public-<id>.json` (AnchorRegistry)                                                                                                                                                                        |
| `PROGRAM_NAMES`                                          | opsional, `{"KODE": {"campus": "…", "prodi": "…"}}` untuk `issuer`                                                                                                                                                          |
| `VALIDATORS_FILE`                                        | opsional: daftar validator QBFT yang dipatok untuk pemeriksaan segel (`docs/deployments/consortium/validators.json`; `chainId`-nya harus sama dengan `CHAIN_ID`). Tanpa ini segel tidak diperiksa (anvil)                   |
| `SERVICE_AUTH_SECRET`                                    | wajib, ≥ 32 karakter, hanya dibagi dengan portal                                                                                                                                                                            |
| `VERIFY_RATE_LIMIT`                                      | bukti per menit per kunci (120)                                                                                                                                                                                             |
| `ACCESS_LOG_SECRET`                                      | opsional, ≥ 32 karakter: rahasia HMAC `credentialRef`; tanpa ini dibuat sekali di `DATA_DIR/access-log.key` (0600). Di produksi isi dari penyimpan rahasia, supaya salinan database saja tidak bisa dikaitkan ke kredensial |
| `ACCESS_RETENTION_DAYS`                                  | masa simpan log akses (365)                                                                                                                                                                                                 |
| `DATA_DIR`, `PORT`, `HOST`                               | `.data` (`verify-api.db`), `4727`, `127.0.0.1`                                                                                                                                                                              |

## Tes

```sh
node --test services/verify-api/test/*.test.ts      # tanpa chain: kunci, 401, 422, batch, 429, log tanpa isi; log akses (HMAC, purpose, nama data, kepemilikan, tanda, masa simpan); bukti pemegang (dikonfirmasi, kunci lain, kedaluwarsa, kunci API lain, dipakai ulang, 409/422)
node --test tests/e2e/test/verify-api.test.ts       # anvil: ijazah sah → valid, diubah → invalid, KTM dicabut → DICABUT, KTM sebelum anchor → MENUNGGU_ANCHOR, 401, 429; riwayat akses per pemilik, tanda di daftar kunci; bukti pemegang dengan kunci konteks ijazah → dikonfirmasi, kunci lain → tidak
```
