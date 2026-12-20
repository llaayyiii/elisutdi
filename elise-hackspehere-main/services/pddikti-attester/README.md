# services/pddikti-attester

**Dijalankan oleh:** PDDikti
**Kunci yang dipegang:** `AUTHORITY_KEY`

**Tidak boleh:** menerima root jadi dari kampus, membaca data kampus selain lewat Neo Feeder, memegang kunci kampus.

## `processQueue()`

1. `GetListKirimanNilai` (akun `PDDIKTI`); per prodi + semester hanya kiriman terbaru yang diproses.
2. Baca `round()` on-chain:
   - belum ada segel kampus → tunggu (kampus kirim Feeder dulu, baru commit);
   - ronde sudah kita buka → selesai;
   - segel kita ada tapi belum dibuka (mis. crash) → `reveal`;
   - selain itu → attest.
3. Attest: `GetDetailNilaiPerkuliahanKelas`, `buildTree` ulang, segel dengan salt baru, simpan `{root, count, salt}`, `attestRoot` dengan alasan `Pemeriksaan kiriman Neo Feeder #<id>`, lalu langsung `reveal` (segel kampus sudah ada).

Dijalankan loop (`POLL_MS`) atau `POST /process`. Satu putaran pada satu waktu.

## Endpoint

| Endpoint            | Isi                                                                                                                                                                                                                                                                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`       | publik                                                                                                                                                                                                                                                                                                                       |
| `POST /process`     | jalankan satu putaran `processQueue()`                                                                                                                                                                                                                                                                                       |
| `GET /queue`        | lihat antrean tanpa menulis apa pun, terbaru dulu: `[{feederId, program, semester, count, submittedAt, registered, step, status}]`; `step` = langkah putaran berikutnya (`wait-campus`, `attest`, `reveal`, `done`), `status` = Menunggu pemeriksaan/Terverifikasi/Data berbeda on-chain (`null` bila prodi tidak terdaftar) |
| `GET /attestations` | riwayat segel PDDikti (tanpa salt)                                                                                                                                                                                                                                                                                           |

## Autentikasi

Semua endpoint kecuali `GET /health` wajib membawa `Authorization: Bearer <token>` dari portal (`@elise/service-auth`, JWT HS256 berumur pendek, audiens `pddikti-attester`) dengan peran `pemerintah`. Token tidak ada, kedaluwarsa, atau salah audiens → 401; peran lain → 403.

## Env

`AUTHORITY_KEY`, `SERVICE_AUTH_SECRET` (wajib: secret bersama dengan portal, minimal 32 karakter; tanpa itu service berhenti saat start), `FEEDER_URL`, `FEEDER_PASSWORD` (`FEEDER_USERNAME` default `PDDIKTI`), `RPC_URL`, `CHAIN_ID`, `DEPLOYMENT`, opsional `DATA_DIR`, `PORT` (4120), `HOST`, `POLL_MS` (5000), `RPC_POLL_MS`.
