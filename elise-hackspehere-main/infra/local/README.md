# infra/local

Seluruh ELISE di satu laptop dengan satu perintah, untuk dev dan hari demo: dua chain anvil, deploy kontrak, mock pihak luar (SIAKAD, Neo Feeder, bank, Dukcapil), satu proses per service, aplikasi verifikasi publik, dan portal.

```sh
corepack pnpm@10 install
pnpm demo                 # jalankan; memakai chain dan data dari run sebelumnya bila ada
pnpm demo -- --reset      # hapus chain, deployment, dan data service, lalu mulai dari awal
pnpm demo:process         # satu putaran antrean PDDikti di demo yang sedang berjalan (sama dengan "Proses antrean" di portal)
pnpm demo:anchor          # anchor blok konsorsium sekarang, tanpa menunggu putaran 30 detik (-- --force: walau hanya blok kosong)
pnpm test:demo            # smoke test launcher (lihat di bawah)
pnpm demo -- --consortium besu   # chain konsorsium di Besu QBFT (infra/besu) alih-alih anvil
ANCHORER_KEY=… pnpm demo -- --public base-sepolia   # chain publik = deployment nyata di Base Sepolia (lihat di bawah)
```

Butuh Node 24, pnpm 10, dan Foundry (`anvil`, `forge`) di `~/.foundry/bin`. Ctrl-C menghentikan semuanya: service dulu, lalu anvil (yang menyimpan state-nya ke disk).

## Yang dijalankan

Port di bawah adalah port pilihan. Bila sedang dipakai, launcher memilih port bebas lain dan mencetak URL yang benar. Port 3000, 3100, 4000, 5174, 8546, 8577, 18545, dan 18546 tidak pernah dipakai karena milik proyek lain di mesin dev.

| Proses             | Port | Kunci yang dipegang | Catatan                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------ | ---- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| anvil konsorsium   | 4701 | -                   | chain id 902026; transaksi langsung ditambang, plus blok kosong tiap 2 detik seperti QBFT, sehingga timelock dewan dan pause guardian tetap berjalan                                                                                                                                                                                                                                                                                                                  |
| anvil publik       | 4702 | -                   | chain id 84532 (pengganti Base Sepolia), blok hanya saat ada transaksi                                                                                                                                                                                                                                                                                                                                                                                                |
| mock SIAKAD        | 4710 | -                   | data akademik kedua kampus (simulasi)                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| mock Neo Feeder    | 4711 | -                   | `/ws/live2.php`; rahasia login per akun (prodi, `PDDIKTI`, `PUSLAPDIK`, `PEMPROV`) dibuat acak setiap run                                                                                                                                                                                                                                                                                                                                                             |
| campus-adapter KSA | 4712 | kampus A (#1)       | `KSA/S1-INFORMATIKA`, Kampus Simulasi A; reveal otomatis tiap 3 detik; notifikasi bank masuk buku kampus dan dibukukan staf (`AUTO_BOOK=0`)                                                                                                                                                                                                                                                                                                                           |
| campus-adapter KSB | 4713 | kampus B (#3)       | `KSB/S1-SISTEM-INFORMASI`, Kampus Simulasi B                                                                                                                                                                                                                                                                                                                                                                                                                          |
| pddikti-attester   | 4714 | PDDikti (#2)        | **tanpa** polling, supaya Data berbeda terlihat; periksa ulang lewat portal (Antrean PDDikti → Proses antrean) atau `pnpm demo:process`                                                                                                                                                                                                                                                                                                                               |
| anchoring-job      | 4715 | anchorer (#4)       | anchor blok konsorsium ke chain publik tiap 30 detik, atau `pnpm demo:anchor` (`POST /anchor` dengan token pemerintah)                                                                                                                                                                                                                                                                                                                                                |
| mock bank          | 4716 | -                   | core banking bank mitra: virtual account dan mutasi mahasiswa terbuka; feed dan refund hanya untuk kunci klien gateway, payout untuk kunci tiap pemberi dana                                                                                                                                                                                                                                                                                                          |
| bank-gateway       | 4717 | bank (#6)           | `BANK` di `PaymentLedger` dan `EducationFund`; ping dari bank + sync tiap 5 detik; memberi tahu kampus dengan HMAC per kampus                                                                                                                                                                                                                                                                                                                                         |
| dana PUSLAPDIK     | 4718 | Puslapdik (#7)      | `services/kip-service` untuk KIP Kuliah: `FUNDER`, akun Feeder `PUSLAPDIK`, kunci klien bank `puslapdik`                                                                                                                                                                                                                                                                                                                                                              |
| dana PEMPROV       | 4719 | Pemprov (#8)        | instance kedua `services/kip-service` untuk beasiswa pemerintah provinsi (simulasi): `FUNDER` sendiri, akun Feeder `PEMPROV`, dikelola akun portal `pemprov`                                                                                                                                                                                                                                                                                                          |
| apps/verifier      | 4700 | -                   | hasil `vite build` di `infra/local/dist/verifier` (di-build ulang hanya bila sumbernya berubah); `config.json` dibuat untuk chain run ini                                                                                                                                                                                                                                                                                                                             |
| mock Dukcapil      | 4721 | -                   | verifikasi NIK + nama + tanggal lahir → cocok / tidak cocok saja; hanya kunci klien identity-relayer (acak per run)                                                                                                                                                                                                                                                                                                                                                   |
| identity-relayer   | 4722 | relayer (#5)        | meneruskan pengikatan NIK yang ditandatangani dompet mahasiswa ke `EthereumDIDRegistry` setelah Dukcapil cocok; kunci hanya bayar gas, tanpa peran                                                                                                                                                                                                                                                                                                                    |
| governance         | 4723 | superadmin (#10)    | Kemdikti: satu-satunya anggota kedua dewan (konsorsium dan publik, 1 persetujuan pemerintah, 0 kampus, masa tunggu 120 detik) dan guardian; usulan dari templat dengan alasan wajib, alasan publik di `GET /public/registry`; `ADDRESS_BOOK` memberi nama lembaga di balik alamat                                                                                                                                                                                     |
| ai-assistant       | 4724 | tidak ada           | pemeriksa dokumen, Asisten mahasiswa, Tanya data; AI **mati** kecuali `ELISE_AI_PROVIDER` di-set di shell launcher (`claude-cli` memakai login `claude` Anda, `anthropic` + `ANTHROPIC_API_KEY`, `featherless` + `FEATHERLESS_API_KEY`); hanya layanan ini yang menerima variabel itu. Lihat `docs/ai.md`. Juga penjelasan usulan tata kelola dan "Jelaskan hasil ini" di verifier (`VERIFIER_ORIGINS` = origin verifier run ini)                                     |
| verify-api         | 4727 | tidak ada           | API verifikasi pemberi kerja (`services/verify-api`): ijazah, nilai, KTM, kwitansi lewat kunci API; setiap run mencabut kunci "HR demo" sebelumnya dan mencetak kunci baru **sekali** di ringkasan, bersama contoh `curl`. Kunci lain dibuat superadmin di portal → API verifikasi. Pada cerita baru, PT Data Nusantara dan PT Contoh Logistik (kunci sendiri, tidak dicetak) memeriksa ijazah Siti (dengan dan tanpa tujuan) dan KTM Dimas, untuk Riwayat akses data |
| apps/web (portal)  | 4720 | -                   | `next dev`; tanpa kunci chain, data hanya dari API service; akun demo dengan sandi `elise2026`; dilewati dengan `--no-web`                                                                                                                                                                                                                                                                                                                                            |

Setiap service adalah proses Node terpisah yang hanya menerima env miliknya sendiri: kuncinya, URL yang ia perlukan, dan path deployment. Tidak ada file env bersama.

### Autentikasi antarlayanan

Setiap run membuat secret acak baru (`SERVICE_AUTH_SECRET`, 43 karakter) untuk setiap service: campus-adapter KSA dan KSB, pddikti-attester, anchoring-job, bank-gateway, setiap layanan dana, identity-relayer, governance, ai-assistant, dan verify-api. Setiap service hanya menerima secret-nya sendiri; portal menerima secret layanan yang ia panggil lewat `CAMPUS_SERVICES`, `ATTESTER_SECRET`, `BANK_GATEWAY_SECRET`, `FUND_SERVICES`, `IDENTITY_RELAYER_SECRET`, `GOVERNANCE_SECRET`, `AI_ASSISTANT_SECRET`, dan `VERIFY_API_SECRET` (anchoring-job tidak dipanggil portal). Cerita demo memakai token yang sama seperti portal. Semua endpoint selain `GET /health` (`GET /public/registry` di governance, yang memang publik: teks alasan di balik hash di chain; dan `POST /payments/notify` di kampus, yang ditandatangani HMAC dengan secret acak per kampus yang juga dipegang bank-gateway, serta ping `POST /bank/events` di gateway) menjawab **401** tanpa token yang sah. Kunci klien core bank (gateway, puslapdik, pemprov) dan kunci klien Dukcapil milik identity-relayer juga acak per run. Pakai portal, atau `pnpm demo:process` / `pnpm demo:anchor`: launcher menulis URL dan secret attester serta anchoring-job run ini ke `<data-dir>/run.json` (mode 0600) dan menghapusnya saat berhenti.

## Cerita demo

Hanya pada deploy baru, lewat API HTTP service (panggilan yang sama dengan yang dibuat portal):

0. Superadmin Kemdikti mengusulkan masa berlaku maksimum KTM 540 hari (templat `setCardMaxValidity`) dengan alasan; hash alasan menjadi `descriptionHash` usulan #0 dan masa tunggu 120 detik berjalan selama sisa cerita.
1. KSA melaporkan semester 20242, PDDikti memeriksa lewat Neo Feeder, lalu status menjadi Terverifikasi.
2. SK yudisium Siti Rahmawati (2305110002) diunggah ke campus-adapter KSA (terenkripsi, SHA-256 dicatat di `DocumentRegistry` sebagai SK yudisium), lalu yudisiumnya dicatat di SIAKAD lewat campus-adapter dengan SK itu. KSA melaporkan semester 20251 (termasuk record YUDISIUM), PDDikti attest, dan status menjadi Terverifikasi.
3. Ijazah #1 terbit sebagai SBT ke dompet mahasiswa (akun dev #16), lalu blok konsorsium di-anchor ke chain publik.
4. Siti mengikat NIK ke DID-nya (`did:ethr:` + dompet #16): dompetnya menandatangani `SetAttribute` atas komitmen NIK ber-salt, identity-relayer mencocokkan NIK, nama, dan tanggal lahir ke mock Dukcapil (cocok), lalu meneruskannya ke `EthereumDIDRegistry`. NIK tidak dicetak, tidak disimpan, dan tidak masuk chain.
5. KSB melaporkan semester 20251 dan terverifikasi. KTM digital terbit (dari laporan 20251 yang Terverifikasi, ke dompet terdaftar masing-masing) untuk mahasiswa yang masih aktif: Dimas (KSA, #1), Putri (#2) dan Bagus (#3) dari KSB; Ahmad dan Siti sudah lulus sehingga tidak mendapat KTM. Bagus lalu mengundurkan diri: status SIAKAD-nya `keluar` dan KTM #3 dicabut dengan alasan (hash di chain). Nilai SI2201 mahasiswa 2307120002 kemudian direvisi di SIAKAD; berita acara bandingnya dicatat sebagai bukti revisi, lalu semester dilaporkan ulang dengan alasan dan bukti itu, sehingga status menjadi Data berbeda sampai PDDikti memeriksa ulang.
6. Keberatan nilai, ditandatangani dompet mahasiswa (kunci dev demo-nya) dan di-relay campus-adapter prodinya: Dimas (KSA) mengajukan keberatan atas IF2203 (#0, DIAJUKAN, menunggu KSA); keberatan Bagus atas SI2201 (#1) menjadi dasar revisi tadi, ditanggapi lalu diselesaikan KSB sebagai DITERIMA dengan kunci kampusnya.
7. Tarif 2025/2026 terbit di `FeeSchedule` dengan kunci kampus masing-masing: UKT golongan 1–3 kedua prodi, biaya wisuda KSA, SPI/IPI KSB.
8. Pembayaran lewat virtual account mock bank, dicatat bank-gateway di `PaymentLedger`, lalu dibukukan admin kampus: UKT Putri (KSB), UKT Siti, dan biaya wisuda Siti (COCOK). UKT Ahmad (2305110001) dicatat bank tetapi **tidak pernah dibukukan KSA**: terlihat di audit sebagai tersembunyi, dan kwitansinya di verifier menulis "belum dibukukan kampus".
9. Dua pemberi dana dengan kuncinya sendiri: **KIP Kuliah 2025** (Puslapdik) memeriksa Siti, Bagus, dan satu NIM fiktif; Siti lolos dan dicairkan (menunggu konfirmasinya), Bagus ditahan karena KSB berstatus data berbeda, NIM fiktif ditahan karena tidak terlapor. **Beasiswa Pemprov 2025** (pemerintah provinsi) mencairkan untuk Dimas, yang sudah mengonfirmasi dengan dompetnya (ACKNOWLEDGED).
   Puslapdik lalu membuka **jendela pengajuan** "KIP Kuliah 2025 jalur pengajuan mandiri" (semester 20251, biaya hidup Rp 950.000): mahasiswa aktif mengajukan sendiri di portal, kampus memverifikasi, Puslapdik menyetujui.
10. UKT Siti jadi terbayar dua kali (sendiri dan KIP Kuliah) → `BAYAR_GANDA` → admin KSA merefund bayarannya sendiri ke dompet Siti; refund menunggu konfirmasi Siti.
11. Setelah masa tunggu selesai, usulan #0 dijalankan (masa berlaku maksimum KTM 540 hari; hanya melebarkan batas, jadi aman kapan pun dijalankan). Lalu usulan #1 diajukan dan dibiarkan dalam masa tunggu: peran `BANK` di `PaymentLedger` untuk bank mitra kedua (#11). Sengaja bukan rotasi kunci KSB: campus-adapter KSB hanya memegang kunci lamanya, dan rotasi di tengah ronde membatalkan reveal KSB yang masih menunggu (segel terikat ke kunci lama), sehingga pemeriksaan ulang PDDikti di alur demo akan gagal. Pemberitahuan di beranda kampus untuk usulan yang mengenai prodinya diuji di `tests/e2e/test/portal-governance.test.ts`.

Setelah siap, launcher mencetak status semester 20251 (KSA Terverifikasi, KSB Data berbeda) dan tautan yang bisa diklik:

- beranda verifikasi publik;
- tautan ijazah yang membuka 2 dari 5 MK (IF1102, IF2202);
- bukti satu nilai (IF2201 Struktur Data) dari laporan yang disepakati;
- **KTM aktif**: KTM Dimas dengan NIM dan email ditutup (AKTIF), dan **KTM dicabut**: KTM Bagus (DICABUT);
- **Cek dokumen**: halaman dokumen verifier; kedua berkas yang dicatat (SK yudisium Siti, bukti revisi KSB) ditulis ulang byte demi byte ke `<data-dir>/dokumen/` setiap start untuk dicoba di sana;
- ringkasan **Keberatan**: #0 milik Dimas masih DIAJUKAN, #1 milik Bagus DITERIMA KSB;
- kwitansi pembayaran yang tersembunyi (UKT Ahmad, belum dibukukan kampus);
- DID Siti yang NIK-nya sudah terikat (masuk sebagai `2305110002` → Identitas digital);
- **Tata kelola**: status usulan #0 dan #1 saat ini (dibaca ulang dari layanan governance setiap start) dan, dengan portal, tautan `/transparansi`;
- URL setiap service dan kedua RPC.

Pada run berikutnya, tautan yang sama dicetak lagi dari `demo.json`.

## Kunci

Semua kunci adalah kunci dev anvil yang sudah diketahui umum (mnemonic `test test … junk`). **Hanya untuk chain lokal**, jangan pernah dipakai di jaringan sungguhan.

| Akun    | Peran                                                                                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| #0      | deployer; melepas semua hak admin ke dewan setelah deploy                                                                                                    |
| #1, #3  | penerbit prodi KSA dan KSB                                                                                                                                   |
| #2      | PDDikti (`AUTHORITY`)                                                                                                                                        |
| #4      | `ANCHORER` di `AnchorRegistry` chain publik                                                                                                                  |
| #5      | identity-relayer (hanya membayar gas untuk tanda tangan DID mahasiswa; tidak punya peran di kontrak)                                                         |
| #6      | bank (`BANK`)                                                                                                                                                |
| #7, #8  | pemberi dana (`FUNDER`): Puslapdik dan pemerintah provinsi                                                                                                   |
| #10     | superadmin Kemdikti: satu-satunya anggota dewan konsorsium dan dewan chain publik (masa tunggu 120 detik) dan guardian; hanya dipegang `services/governance` |
| #11     | bank mitra kedua (simulasi) dalam usulan #1 yang dibiarkan di masa tunggu; tanpa service                                                                     |
| #16–#20 | dompet demo mahasiswa (Siti #16, Ahmad #17, Dimas #18, Putri #19, Bagus #20); Siti #16 juga pemegang ijazah; Dimas, Putri, Bagus pemegang KTM                |

Kedua anvil mendanai 20 akun, termasuk superadmin #10.

## Konsorsium Besu

Dengan `--consortium besu`, chain konsorsium adalah jaringan 4 validator QBFT dari [`infra/besu`](../besu/README.md), bukan anvil; chain publik tetap anvil.

- Launcher menyambung ke `--besu-rpc` (default `http://127.0.0.1:4730`). Bila jaringan di alamat default belum berjalan, launcher menjalankan `pnpm besu:up` dulu. Jaringan Besu bukan anak launcher: tetap berjalan setelah Ctrl-C, hentikan dengan `pnpm besu:down`.
- Chain id dibaca dari jaringan (902026 dari genesis); `--consortium-chain-id` yang berbeda ditolak.
- State default di `infra/local/.data/besu/` (terpisah dari run anvil). Chain-nya sendiri ada di volume Docker, jadi di sini tidak ada `chain/consortium.json`; deployment dipakai ulang bila kontraknya masih ada di Besu dan sidik jarinya sama. Setelah `pnpm besu:reset`, launcher mendeteksi kontrak yang hilang lalu deploy dan mengisi cerita lagi.
- Tidak ada heartbeat atau `anvil_setTime`: Besu membuat blok tiap 2 detik dengan jam nyata. Cerita demo menunggu masa tunggu dewan secara nyata; `--council-delay <detik>` mengubahnya (ikut sidik jari deployment).
- Bukti storage ijazah memakai aturan hash blok QBFT (lihat `infra/besu/README.md`).
- `pnpm demo:process` dan `pnpm demo:anchor` butuh `-- --data-dir infra/local/.data/besu`; launcher mencetak perintah lengkapnya.

## Chain publik Base Sepolia

Dengan `--public base-sepolia`, chain publik bukan anvil kedua tetapi deployment `AnchorRegistry` yang sudah ada di Base Sepolia (chain 84532), dibaca dari [`docs/deployments/base-sepolia.json`](../../docs/deployments/base-sepolia.json). Bisa digabung dengan `--consortium anvil` (default) maupun `--consortium besu`.

```sh
# kunci anchorer hanya lewat env, dari file di luar repo (mode 600), tanpa pernah dicetak
ANCHORER_KEY="$(grep '^ANCHORER_KEY=' /path/di/luar/repo/deploy.env | cut -d= -f2-)" \
  corepack pnpm@10 demo -- --public base-sepolia
# konsorsium Besu + Base Sepolia
ANCHORER_KEY=… corepack pnpm@10 demo -- --consortium besu --public base-sepolia
# deployment publik lain: file JSON (bentuk docs/deployments/*.json atau public-<chainId>.json dari DeployPublic) + RPC
ANCHORER_KEY=… corepack pnpm@10 demo -- --public-deployment <file.json> --public-rpc https://rpc.contoh
```

- Tidak ada anvil publik dan tidak ada `DeployPublic`: launcher hanya membaca chain itu (chain id, kode `AnchorRegistry`, peran `ANCHORER` kunci di env, saldo, anchor terakhir) lalu mulai. Tanpa `ANCHORER_KEY`, kunci yang salah format, atau kunci yang bukan anchorer yang tercatat di file, launcher berhenti dengan pesan yang jelas.
- `ANCHORER_KEY` hanya diteruskan ke proses anchoring-job sebagai `ANCHOR_KEY`. Jangan menaruhnya di repo, `.env` yang di-commit, log, atau tangkapan layar.
- Data run ada di `infra/local/.data/base-sepolia/` (dengan Besu: `.data/besu-base-sepolia/`); `pnpm demo:anchor -- --data-dir infra/local/.data/base-sepolia`.
- anchoring-job: putaran tiap **300 detik** (lokal tetap 30; ubah dengan `--anchor-interval <detik>`, 0 = hanya saat diminta) dan **dilewati bila konsorsium hanya membuat blok kosong** sejak anchor terakhir. Setelah ijazah atau KTM terbit, diperpanjang, atau dicabut, campus-adapter meminta anchor (`POST /anchor/request`, dengan secret permintaan per kampus); permintaan digabung (15 detik) dan berjarak minimal 60 detik. Receipt ditunggu sampai 120 detik dengan retry RPC; transaksi yang belum masuk blok dicek lagi di putaran berikutnya, bukan dikirim ulang. Tx anchor terakhir ada di `GET /status` (`lastTx`, `lastTxUrl`) dan log anchoring-job.
- `AnchorRegistry` di Base Sepolia dipakai bersama: ia hanya menerima blok konsorsium di atas `latestBlock`, mungkin dari run lain. Chain konsorsium anvil yang baru dimajukan dengan blok kosong melewati blok itu (`anvil_mine`); untuk Besu launcher hanya memperingatkan berapa blok lagi. Bukti di verifier selalu memakai anchor terbaru, jadi satu run aktif per registry.
- Verifier memakai `config.json` dengan `publicRpc` Base Sepolia, `publicName` dan `publicExplorer`; bukti ijazah dan KTM menampilkan "Tercatat di Base Sepolia pada blok #N" dengan tautan ke transaksinya di BaseScan. Sisi publik hanya butuh `eth_call` (dan `eth_getLogs` ≤ 200 blok untuk mencari tautan tx, opsional); `eth_getProof` tetap ke RPC konsorsium (anvil atau Besu). `/transparansi` di portal menampilkan blok konsorsium terakhir yang disalin dan tautan tx-nya.
- **Biaya**: satu `anchor()` ±50 ribu gas; di Base Sepolia (±0,006 gwei + biaya data L1) sekitar 0,0000005 ETH. Run pertama (cerita demo) membuat ±3 transaksi; setelah itu paling banyak 12 per jam saat konsorsium sibuk dan nol saat diam. 0,01 ETH cukup untuk ribuan anchor. ETH testnet dari faucet Base Sepolia.

## State dan reset

Semua state ada di `infra/local/.data/` (di-ignore git):

```
.data/
├── chain/          state anvil (--state): dimuat saat start, disimpan saat berhenti dan tiap 30 detik
├── deployments/    salinan JSON dari Deploy.s.sol + sidik jari sumber kontrak (contracts/deployments/ tidak ditinggali file)
├── services/       SQLite SIAKAD, Feeder, bank, kedua campus-adapter (+ files/ terenkripsi dan files.key 0600), attester, bank-gateway, layanan dana, identity-relayer (hanya komitmen NIK)
├── dokumen/        berkas demo yang dicatat di DocumentRegistry, untuk dicoba di verifier
├── logs/           satu log per proses, dikosongkan setiap start
├── demo.json       hasil cerita demo (tautan, token, blok)
├── pids.json       proses yang sedang berjalan
└── run.json        URL dan secret attester dan anchoring-job run ini untuk `pnpm demo:process` / `demo:anchor` (0600, dihapus saat berhenti)
```

- State chain bertahan antar-run bersama blok kosong tiap 2 detik. Deploy dan cerita demo hanya dijalankan bila belum ada.
- Chain yang dimuat dari disk melanjutkan waktu saat ia disimpan, jadi jamnya dimajukan ke waktu sekarang saat start.
- anvil hanya memegang state blok yang ia tambang sejak dimuat. Karena itu launcher langsung membuat anchor baru setelah start, agar bukti storage di verifier memakai blok yang masih ada.
- Launcher menghapus data dan mulai dari awal secara otomatis bila run sebelumnya tidak selesai (data tidak lengkap), bila ada file `.sol` di `contracts/src` atau `contracts/script` atau konfigurasi deploy (peran, prodi, pemberi dana, dewan) yang berubah sejak deploy terakhir, bila kontrak tidak ada di chain tersimpan, atau bila chain tertinggal dari data service (misalnya anvil dimatikan paksa sebelum sempat menyimpan).
- Setiap campus-adapter mendapat token impor nilai SIAKAD-nya sendiri (`SIAKAD_IMPORT_TOKEN`), dibuat baru setiap run dan hanya diberikan ke mock SIAKAD (`IMPORT_TOKENS`) dan campus-adapter itu.
- `FILES_KEY` setiap campus-adapter dibuat sekali (32 byte acak) dan disimpan di `services/campus-ks*/files.key` (mode 0600), jadi dokumen dan pas foto terenkripsi tetap terbaca di run berikutnya. Setiap layanan dana mendapat `FILES_KEY`-nya sendiri dengan cara yang sama (`services/fund-*/files.key`) untuk berkas pendukung pengajuan beasiswa.
- `--reset` menghapus `chain/`, `deployments/`, `services/` (termasuk berkas dokumen dan `files.key`), `web/` (akun portal), `logs/`, `dokumen/`, dan `demo.json`. Build verifier tetap disimpan.

## Opsi

| Opsi                         | Isi                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `--reset`                    | mulai dari awal                                                                                                    |
| `--data-dir <dir>`           | lokasi state (default `infra/local/.data`, atau `.data/besu` dengan Besu)                                          |
| `--consortium anvil\|besu`   | chain konsorsium (default anvil); lihat "Konsorsium Besu"                                                          |
| `--besu-rpc <url>`           | RPC jaringan Besu (default `http://127.0.0.1:4730`)                                                                |
| `--council-delay <detik>`    | masa tunggu dewan tata kelola (default 120)                                                                        |
| `--random-ports`             | semua port dipilih acak, bukan port pilihan                                                                        |
| `--no-web`                   | tanpa portal (`apps/web`)                                                                                          |
| `--web-build`                | portal dari build produksi (`next start`); build dulu dengan `pnpm build:web`                                      |
| `--consortium-chain-id <id>` | default 902026 (dengan Besu: harus sama dengan genesis)                                                            |
| `--public-chain-id <id>`     | default 84532 (hanya anvil publik lokal)                                                                           |
| `--public <jaringan>`        | chain publik yang sudah ada dari `docs/deployments/<jaringan>.json`, mis. `base-sepolia`; butuh env `ANCHORER_KEY` |
| `--public-deployment <file>` | deployment publik lain (JSON); dengan `--public-rpc <url>` bila file tidak menyebut RPC                            |
| `--public-rpc <url>`         | RPC chain publik (menggantikan RPC di file)                                                                        |
| `--anchor-interval <detik>`  | putaran anchoring-job (default 30 lokal, 300 untuk chain publik nyata; 0 = hanya saat diminta)                     |

Env `PRIVY_APP_ID` (opsional) di shell yang menjalankan `pnpm demo` diteruskan ke portal: dompet digital mahasiswa menjadi dompet tertanam Privy (lihat README utama untuk Allowed domains). Nilainya tidak dicetak; launcher hanya menulis dompet mana yang aktif.

## Smoke test

`pnpm test:demo` menjalankan launcher tanpa terminal, di folder sementara, dengan port dan chain id acak dan tanpa portal (`--no-web`, karena `next dev` hanya boleh satu per folder), jadi aman dijalankan saat `pnpm demo` sedang berjalan. Tes ini:

1. menunggu "ELISE is ready" (ringkasan launcher berbahasa Inggris) dan mengambil tautan yang dicetak;
2. membaca `config.json` dari host verifier, lalu memverifikasi paket ijazah dengan `@elise/credentials` dan `@elise/stateproof` terhadap chain yang sedang berjalan (semua pemeriksaan `ok`, 3 MK tersembunyi), bukti nilai (Terverifikasi), serta kedua tautan KTM (`aktif` dan `dicabut`, NIM dan email tertutup); kedua berkas di `dokumen/` tercatat (`valid`, jenis SK yudisium dan bukti revisi) dan salinan yang diubah satu byte tidak (`notFound`); `files.key` kedua kampus bermode 0600 dan tetap sama di run kedua;
3. memeriksa kwitansi pembayaran tersembunyi yang dicetak terhadap `PaymentLedger`: hasilnya `unbooked` ("belum dibukukan kampus");
4. memastikan usulan #0 dijalankan dan kedua alasan dipublikasikan di `GET /public/registry` governance, sementara `GET /state` dan semua aksinya menjawab 401 tanpa token; memastikan kedua keberatan tercatat (output cerita dan ringkasan), lalu API campus-adapter (termasuk `GET /objections`), pddikti-attester, anchoring-job, bank-gateway, kedua layanan dana, identity-relayer, feed bank, dan verifikasi Dukcapil menjawab 401 tanpa token/kunci, dan tidak ada peringatan di log service;
5. mengirim SIGINT dan memastikan launcher keluar dengan kode 0 dan kelima belas prosesnya (2 anvil, 13 service) sudah berhenti;
6. menjalankan launcher sekali lagi pada folder yang sama: tidak ada deploy ulang atau cerita ulang, dan tautan yang sama tetap lolos verifikasi.

Smoke test konsorsium Besu ada di `pnpm test:besu` (butuh Docker), lihat `infra/besu/README.md`.

## Pemecahan masalah

| Gejala                                                        | Penyebab dan solusi                                                                                                                            |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `forge script … gagal` saat kompilasi                         | Kontrak atau `Deploy.s.sol` sedang diubah. Cek dengan `cd contracts && forge build`.                                                           |
| `anvil tidak bisa dijalankan` / `forge tidak bisa dijalankan` | Foundry belum terpasang di `~/.foundry/bin` (`foundryup`).                                                                                     |
| `vite tidak ditemukan`                                        | Jalankan `corepack pnpm@10 install`.                                                                                                           |
| `<service> berhenti tiba-tiba`                                | Lihat log yang disebut di pesan (`infra/local/.data/logs/<service>.log`). Launcher menghentikan semuanya supaya tidak ada demo setengah jalan. |
| URL berbeda dari tabel                                        | Port pilihan sedang dipakai, jadi pakai URL yang dicetak. Tautan ijazah dan nilai tetap berlaku karena isinya ada di fragmen `#…`.             |
| Launcher sebelumnya dimatikan paksa (`kill -9`)               | Proses sisanya dihentikan otomatis pada start berikutnya (dicocokkan dari `pids.json`).                                                        |
| Verifier menulis "menunggu anchor"                            | Ijazah lebih baru dari anchor terakhir. Tunggu ≤ 30 detik atau `pnpm demo:anchor`.                                                             |
| Portal tampil tapi menu, tema, atau animasi tidak jalan       | Buka lewat `127.0.0.1` atau `localhost` seperti yang dicetak; host lain diblokir server dev Next (`allowedDevOrigins` di `next.config.ts`).    |
| `portal berhenti saat dijalankan`                             | Biasanya masih ada `next dev` lain untuk `apps/web`. Hentikan dulu, atau jalankan demo dengan `--no-web`. Lihat `logs/portal.log`.             |
| Status atau data terlihat aneh                                | `pnpm demo -- --reset`.                                                                                                                        |

## Kode

`src/` juga dipakai oleh `tests/e2e`: `ports.ts` (port bebas dan port yang dicadangkan), `parties.ts` (kunci per pihak, prodi), `anvil.ts`, `deploy.ts` (`forge script` dengan env per pihak), `static.ts`, dan `verifier.ts` (build dan `config.json`). `main.ts` adalah launcher, `seed.ts` berisi cerita demo (dengan token layanan per panggilan), `process-queue.ts` adalah `pnpm demo:process`, `anchor-now.ts` adalah `pnpm demo:anchor`, dan `processes.ts` mengelola proses anak.
