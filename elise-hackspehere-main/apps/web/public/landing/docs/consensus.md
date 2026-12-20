# infra/besu

Konsorsium ELISE di Hyperledger Besu: **4 validator QBFT** di Docker, satu per lembaga. Ini pengganti chain konsorsium anvil di `pnpm demo` (`--consortium besu`); chain publik tetap anvil.

```sh
pnpm besu:up                           # nyalakan 4 validator (init dulu bila network/ belum ada), tunggu blok berjalan
pnpm demo -- --consortium besu         # seluruh ELISE dengan Besu sebagai chain konsorsium
pnpm besu:status                       # container, blok terakhir, jumlah peer dan validator
pnpm besu:down                         # hentikan node; chain tetap ada di volume Docker
pnpm besu:reset                        # hapus volume, mulai lagi dari blok genesis
pnpm besu:init -- --chain-id 902026 --block-period 2   # tulis ulang genesis + kunci (deterministik)
pnpm test:besu                         # smoke test (butuh Docker, tidak masuk pnpm verify)
```

Butuh Docker (OrbStack atau Docker Desktop) dengan `docker compose`. Image dipatok ke `hyperledger/besu:26.11.1`.

## Validator dan lembaga

| Node (container)      | Lembaga                      | Alamat validator                             | IP (jaringan Docker) | JSON-RPC di host            |
| --------------------- | ---------------------------- | -------------------------------------------- | -------------------- | --------------------------- |
| `elise-besu-kemdikti` | Kemdikti (pemerintah pusat)  | `0x83d7E5aE50587F6DCc8b649260EAD88651F42BD6` | 10.247.26.11         | `127.0.0.1:4730`            |
| `elise-besu-lldikti`  | LLDIKTI (pemerintah wilayah) | `0xB61286a8003364e2EE4A9E7b19fA055706afC83C` | 10.247.26.12         | `127.0.0.1:4731` (cadangan) |
| `elise-besu-ptn`      | Perwakilan PTN               | `0x7Dce2803B7CcA27C5877993cDfbe9a3D164Faaa2` | 10.247.26.13         | -                           |
| `elise-besu-pts`      | Perwakilan PTS               | `0x31dcc473c6285310A2a89c2a8E5d126527395Ab0` | 10.247.26.14         | -                           |

Pembagiannya sama dengan dewan tata kelola yang dirancang (pemerintah + kampus). QBFT dengan 4 validator tahan 1 validator mati atau curang (butuh 3 dari 4 tanda tangan per blok): pemerintah saja (2 node) tidak bisa membuat blok tanpa minimal satu perwakilan kampus, dan sebaliknya. Di demo ini dewan tata kelola di kontrak tetap satu superadmin; validator hanya menentukan siapa yang ikut menyegel blok, bukan siapa yang memegang peran di kontrak.

Kunci validator diturunkan dari seed publik (`keccak256("elise-besu-validator-<id>")`), jadi `pnpm besu:init` selalu menulis genesis yang sama. Seperti kunci dev anvil, kunci ini **diketahui umum dan hanya untuk jaringan lokal**. Di produksi setiap lembaga membuat kuncinya sendiri dan hanya alamatnya yang masuk ke genesis.

## Genesis

`src/network.ts` menulis `network/genesis.json` dan `network/<node>/key` (di-ignore git), serta `.env` untuk `docker compose`:

- **chain id 902026** (sama dengan default anvil konsorsium), **QBFT dengan blok tiap 2 detik**. Besu membuat blok sendiri, termasuk blok kosong, jadi timelock dewan dan pause guardian berjalan tanpa heartbeat dari launcher.
- **Shanghai dan Cancun aktif dari genesis**, karena `contracts/` dikompilasi dengan `evm_version = "cancun"`.
- **Gas gratis**: `zeroBaseFee` di genesis dan `min-gas-price=0` di node. Transaksi `send` dari `@elise/chain` (EIP-1559 dengan estimasi viem) dan `forge script` berjalan tanpa diubah.
- Akun dev #0–#29 (mnemonic `test test … junk`, sama dengan `infra/local/src/parties.ts`) diberi saldo 10.000 ETH.

Genesis yang sudah dipakai jaringan tidak bisa diganti. Setelah `besu:init` dengan opsi lain, jalankan `pnpm besu:reset`.

## Node

Satu `config/besu.toml` untuk semua node: API `ETH, NET, WEB3, QBFT, TXPOOL` (termasuk `eth_getProof`), CORS terbuka karena verifier publik membaca konsorsium dari browser, dan penyimpanan **FOREST**. FOREST menyimpan semua state historis, jadi `eth_getProof` menjawab untuk blok mana pun yang di-anchor. BONSAI (default Besu) hanya menyimpan 512 blok terakhir, sekitar 17 menit.

Hanya node Kemdikti dan LLDIKTI yang membuka JSON-RPC ke host, dan hanya di `127.0.0.1`. Node lain bicara lewat jaringan Docker sendiri (`10.247.26.0/24`, p2p di port 30303 dalam jaringan itu). Node Kemdikti menjadi bootnode.

## Sumber daya

| Batas per node   | Nilai (bisa diubah)      |
| ---------------- | ------------------------ |
| heap JVM         | `-Xmx512m` (`BESU_HEAP`) |
| memori container | 1 GB (`BESU_MEM_LIMIT`)  |
| CPU              | 1 core (`BESU_CPUS`)     |

Terukur di OrbStack (8 CPU, ~4 GB RAM): ±250 MB per node setelah start, ±300–375 MB setelah cerita demo, jadi ±1,3 GB untuk keempatnya. CPU ±10–25% per node saat diam (blok kosong tiap 2 detik). Volume datanya beberapa MB.

Restart policy `on-failure`: node yang crash dinyalakan lagi, tetapi jaringan tidak ikut menyala sendiri setelah Docker restart. Nyalakan lagi dengan `pnpm besu:up`.

## Bedanya dengan anvil

| Hal                       | anvil (`pnpm demo`)                                       | Besu (`pnpm demo -- --consortium besu`)                                                    |
| ------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Blok                      | ditambang langsung per transaksi + blok kosong tiap 2 dtk | QBFT tiap 2 dtk; transaksi menunggu blok berikutnya (rata-rata ±1 dtk lebih lama)          |
| Persistensi               | file `--state` di `.data/chain/`                          | volume Docker; launcher hanya menyimpan deployment dan data service di `.data/besu/`       |
| Proses                    | anak launcher, berhenti saat Ctrl-C                       | jaringan terpisah, tetap berjalan setelah Ctrl-C (`pnpm besu:down`)                        |
| Waktu                     | `anvil_setTime` saat start, `evm_increaseTime` di tes e2e | jam nyata; tidak ada lompatan waktu. Masa tunggu dewan bisa dipendekkan: `--council-delay` |
| Hash blok                 | keccak256(RLP(header))                                    | aturan QBFT (lihat di bawah)                                                               |
| State historis            | hanya blok sejak dimuat                                   | semua blok (FOREST)                                                                        |
| Blok terbaru              | selalu ada                                                | sesaat bisa `null` saat blok diimpor; `rpcTransport` di `@elise/chain` bertanya ulang      |
| Tes e2e (`pnpm test:e2e`) | ya                                                        | tidak: tes itu memakai RPC khusus anvil (`evm_increaseTime`, `anvil_setBalance`)           |

Cerita demo tidak bergantung pada lompatan waktu: usulan tata kelola #0 diajukan di awal dan dijalankan setelah masa tunggu nyata (120 detik, biasanya sudah lewat saat cerita selesai di Besu). Dengan `--council-delay <detik>` dewan di-deploy dengan masa tunggu lain; nilainya ikut sidik jari deployment, jadi mengubahnya berarti deploy ulang.

## Hash blok QBFT dan bukti storage

`packages/stateproof` membuktikan storage konsorsium (ijazah) dengan menghitung ulang hash header blok yang di-anchor. Di Besu QBFT, hash itu **bukan** `keccak256(RLP(header))` dari field yang dikembalikan `eth_getBlockByNumber`:

- `extraData` QBFT berisi `RLP([vanity 32 byte, daftar validator, vote, round, commit seals])`.
- Commit seal adalah tanda tangan validator atas hash blok, jadi baru ada setelah hash ditentukan. Besu menghitung hash blok dari header yang `extraData`-nya memakai **daftar seal kosong** (vanity, validator, vote, dan round tetap). Hash inilah yang menjadi `hash` di RPC, `parentHash` blok berikutnya, dan yang dicatat anchoring-job.
- RPC mengembalikan `extraData` lengkap dengan seal, sehingga hash Ethereum biasa dari field RPC tidak cocok.

`qbftHeaderHash` menerapkan aturan itu, dan `proveAnchoredStorage` menerima hash yang cocok dengan aturan Ethereum (anvil) atau QBFT (Besu). Keduanya keccak256 atas RLP semua field header, termasuk `stateRoot`, jadi keamanannya sama: RPC konsorsium yang berbohong tetap tidak bisa menyamai hash yang di-anchor.

Commit seal juga diperiksa di browser: setiap seal adalah tanda tangan validator atas hash QBFT itu (seal dikosongkan, round tetap), dan `verifyQbftSeals` memulihkan penanda tangannya lalu meminta ⌈2n/3⌉ (3 dari 4) validator berbeda dari daftar yang dipatok di `docs/deployments/consortium/validators.json` (nama: Kemdikti, LLDIKTI, PTN, PTS; bukan dari RPC). `pnpm demo -- --consortium besu` memasukkan daftar itu ke `config.json` verifier dan `VALIDATORS_FILE` verify-api. Di blok yang di-anchor ini pemeriksaan tambahan; untuk catatan yang ditulis setelah anchor terakhir, storage dibuktikan di blok terbaru yang disegel kuorum ("menunggu anchor", dengan baris bukti tambahan).

Diuji terhadap blok Besu sungguhan: `packages/stateproof/test/fixture-besu.json` (ditulis `pnpm --filter @elise/stateproof fixture -- --besu http://127.0.0.1:4730`) berisi header dengan 3 commit seal (Kemdikti, LLDIKTI, PTS) dan `eth_getProof` dari Besu (slot terisi, slot kosong, akun yang tidak ada). `eth_getProof` Besu memakai format yang sama dengan anvil dan lolos verifikasi trie yang sama.

## Smoke test

`pnpm test:besu` membuat jaringan Besu sendiri (project compose `elise-besu-test-<pid>`, port RPC acak, subnet lain), jadi tidak menyentuh jaringan `elise-besu`. Karena memori, matikan dulu jaringan utama (`pnpm besu:down`) bila Docker hanya punya ±4 GB. Tes ini:

1. menyalakan 4 validator dan menunggu blok;
2. menjalankan `pnpm demo -- --consortium besu --council-delay 30 --random-ports --no-web` di folder sementara dan menunggu "ELISE siap";
3. memastikan blok yang di-anchor hanya cocok dengan aturan hash QBFT, lalu memverifikasi tautan ijazah (termasuk bukti storage SBT lewat `eth_getProof` Besu), bukti nilai, dan kedua tautan KTM;
4. mengirim SIGINT: launcher keluar dengan kode 0, keempat belas prosesnya berhenti, dan Besu tetap membuat blok;
5. menjalankan launcher sekali lagi: deployment dipakai ulang tanpa cerita ulang, dan tautan yang sama tetap lolos;
6. `docker compose down -v` untuk jaringan tes.

## Belum

- Validator masih di satu mesin dan satu jaringan Docker; produksi butuh node di tiap lembaga, permissioning node (`permissions-nodes`), TLS, dan RPC yang tidak terbuka untuk semua origin.
- Penambahan atau pencabutan validator (`qbft_proposeValidatorVote`) belum dihubungkan ke dewan tata kelola; daftar validator yang dipatok verifier (`docs/deployments/consortium/validators.json`) harus diperbarui manual bila validator berubah.
