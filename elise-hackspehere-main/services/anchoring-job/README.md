# services/anchoring-job

**Dijalankan oleh:** operator konsorsium
**Kunci yang dipegang:** `ANCHOR_KEY`, pemegang peran `ANCHORER` di `AnchorRegistry` chain publik

Menyalin hash blok terbaru konsorsium ke `AnchorRegistry` di chain publik (Base Sepolia, atau anvil kedua saat dev). Setelah tercatat di sana, hash itu tidak bisa diubah operator konsorsium, sehingga siapa pun bisa membuktikan isi kontrak konsorsium terhadapnya (`packages/stateproof`), misalnya saat memverifikasi ijazah.

**Tidak boleh:** menulis apa pun ke konsorsium; memegang kunci kampus, PDDikti, atau bank.

## `anchorOnce()`

1. Baca blok `latest` konsorsium dan `latest()` di `AnchorRegistry`.
2. Bila blok konsorsium tidak lebih baru → `{action: 'skipped', reason: 'not-newer'}` (kontrak juga menolak `NotIncreasing`).
3. Dengan `skipIdle` (default di service: `SKIP_IDLE=1`) dan tanpa `force`: bila blok yang di-anchor adalah milik konsorsium ini dan semua blok sesudahnya kosong (hanya heartbeat) → `{action: 'skipped', reason: 'idle'}`. Blok yang sudah diperiksa diingat, jadi tiap putaran hanya membaca blok baru; jarak lebih dari 5000 blok langsung di-anchor.
4. Selain itu `anchor(number, hash)` → `{action: 'anchored', blockNumber, blockHash, tx, publicBlock}`. Receipt ditunggu `RECEIPT_TIMEOUT_MS` (120 dtk); bila lewat, tx dicatat sebagai tertunda (`reason: 'pending'`) dan dicek lagi di putaran berikutnya tanpa dikirim ulang. RPC publik dipanggil dengan retry dan backoff.

Dijalankan loop tiap `INTERVAL_MS`, lewat `POST /anchor`, atau lewat `POST /anchor/request`; satu putaran pada satu waktu. Tidak ada database: seluruh state ada di `AnchorRegistry` (tx anchor terakhir dicari ulang dari event `Anchored` bila proses baru mulai).

### Interval

| Chain publik                     | `INTERVAL_MS` | `REQUEST_DELAY_MS` | `REQUEST_MIN_GAP_MS` |
| -------------------------------- | ------------- | ------------------ | -------------------- |
| lokal (`127.0.0.1`, `localhost`) | 30 000        | 1 000              | 0                    |
| lainnya (Base Sepolia, berbayar) | 300 000       | 15 000             | 60 000               |

Semuanya bisa diganti lewat env (0 = loop mati).

## Endpoint

| Endpoint               | Isi                                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /health`          | alamat anchorer dan registry                                                                                                                                                   |
| `GET /status`          | `consortiumHead`, `latestAnchored`, `lagBlocks`, `ageSec`, `late` (anchor terakhir lebih tua dari `MAX_AGE_SEC`), `lastTx`, `lastTxBlock`, `lastTxUrl`, `pendingTx`, `network` |
| `POST /anchor`         | jalankan `anchorOnce` sekarang (`{"force": true}`: walau hanya blok kosong, mis. anvil yang baru dimuat ulang)                                                                 |
| `POST /anchor/request` | minta anchor segera (202, `{scheduled, at}`); permintaan digabung dan diberi jarak                                                                                             |

## Autentikasi

Semua endpoint kecuali `GET /health` wajib membawa `Authorization: Bearer <token>` dari `@elise/service-auth` (JWT HS256 berumur pendek, audiens `anchoring-job`) dengan peran `pemerintah` (operator konsorsium), ditandatangani dengan `SERVICE_AUTH_SECRET` milik service ini. Tanpa token, token rusak/kedaluwarsa, atau audiens lain → 401; peran lain → 403. Loop `INTERVAL_MS` tidak butuh token.

`POST /anchor/request` juga menerima token kampus (peran `admin`, `program` = kode prodi) yang ditandatangani dengan secret permintaan prodi itu (`ANCHOR_REQUEST_SECRETS`). Secret ini hanya membuka endpoint permintaan, tidak `/anchor` atau `/status`.

## Env

`SERVICE_AUTH_SECRET` (wajib, minimal 32 karakter; tanpa itu service tidak mau start), `ANCHOR_KEY`, `CONSORTIUM_RPC_URL`, `PUBLIC_RPC_URL`, `PUBLIC_CHAIN_ID`, `PUBLIC_DEPLOYMENT` (path `contracts/deployments/public-<chainId>.json` dari `Deploy.s.sol:DeployPublic`), `PUBLIC_DEPLOYMENT` juga boleh berupa `docs/deployments/<jaringan>.json` (mis. Base Sepolia). Opsional `INTERVAL_MS`, `REQUEST_DELAY_MS`, `REQUEST_MIN_GAP_MS` (lihat Interval), `SKIP_IDLE` (1), `RECEIPT_TIMEOUT_MS` (120000), `ANCHOR_REQUEST_SECRETS` (`<kode prodi>=<secret>,…`, masing-masing minimal 32 karakter), `PUBLIC_NETWORK_NAME`, `PUBLIC_EXPLORER_URL` (untuk `/status`), `MAX_AGE_SEC` (3600), `PORT` (4160), `HOST` (127.0.0.1), `RPC_POLL_MS`.

Kode: `createAnchoringJob(config)` (`anchorOnce({force})`, `status`, `last`), `createApp(config)` (`app`, `poll(ms)`, `close`), `timingFor(rpcUrl, env)`, `configFromEnv()`, `start()`.

## Belum ada

Anchor ke lebih dari satu chain publik (mis. Ethereum L1 / OpenTimestamps) dan notifikasi aktif saat `late`.
