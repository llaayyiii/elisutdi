# Blockchain ELISE: cara kerja dan mekanisme

Riset tentang jaringan blockchain ELISE: bentuknya, cara kerjanya, dan kenapa dirancang begitu. Bagian 1–9 adalah
penjelasan (diambil dari kode dan README di repo ini); bagian 10 berisi teks siap pakai untuk landing page dalam bahasa
Inggris dan Indonesia.

Sumber kebenaran tetap kode: `contracts/`, `infra/besu/`, `packages/stateproof/`, `packages/credentials/`,
`services/anchoring-job/`. Daftar fitur lengkap ada di [features.md](features.md), ancaman dan asumsi di
[threat-model/](threat-model/README.md).

---

## 1. Ringkasan dalam satu paragraf

ELISE memakai **dua chain**. Data utama dicatat di **jaringan konsorsium Hyperledger Besu** dengan konsensus **QBFT**,
yang dijalankan bersama oleh 4 lembaga (Kemdikti, LLDIKTI, perwakilan PTN, perwakilan PTS). Yang masuk ke chain hanya
**hash, Merkle root, dan status**, tidak pernah nama, NIM, NIK, nilai, atau jumlah uang. Secara berkala, hash blok
konsorsium **ditambatkan (anchor) ke Base Sepolia**, chain publik, supaya riwayat konsorsium tidak bisa ditulis ulang
diam-diam, bahkan oleh para validatornya sendiri. Siapa pun bisa memverifikasi ijazah, KTM, nilai, kwitansi, atau
dokumen **langsung dari browser**, tanpa memercayai server ELISE.

## 2. Fakta kunci

| Hal                     | Nilai                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| Chain utama             | Konsorsium Hyperledger Besu (image `hyperledger/besu:26.11.1`), permissioned                     |
| Konsensus               | QBFT (Byzantine Fault Tolerant, Proof of Authority)                                              |
| Validator               | 4: Kemdikti, LLDIKTI, PTN, PTS                                                                   |
| Kuorum                  | ⌈2n/3⌉ = 3 dari 4 tanda tangan per blok; tahan 1 validator mati atau curang                      |
| Waktu blok              | 2 detik, finalitas langsung (tidak ada fork atau reorg)                                          |
| Chain ID konsorsium     | 902026                                                                                           |
| Biaya gas               | Gratis (`zeroBaseFee`, `min-gas-price=0`); tidak ada token                                       |
| EVM                     | Shanghai + Cancun aktif dari genesis; kontrak Solidity (Foundry, OpenZeppelin 5.6.1)             |
| Chain publik (saksi)    | Base Sepolia (chain ID 84532), L2 Ethereum                                                       |
| Kontrak di chain publik | `AnchorRegistry` `0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1`, `GovernanceCouncil` `0x2bA3…afDD` |
| Frekuensi anchor        | Tiap 5 menit di Base Sepolia (blok kosong dilewati), plus segera setelah ijazah/KTM terbit       |
| Biaya anchor            | ±0,0000005 ETH per anchor                                                                        |
| Kontrak                 | 11 kontrak + 1 library; 200+ tes Foundry                                                         |

## 3. Kenapa blockchain, dan kenapa bentuknya begini

| Masalah (lihat OUTLINE slide 2)                                  | Sifat blockchain yang menjawabnya                                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Data bocor karena disalin ke banyak database pusat               | Yang dibagikan hanya **bukti** (hash, Merkle proof); datanya tetap di sumbernya            |
| Sistem rapuh: satu admin atau satu peretas bisa mengubah catatan | Catatan **append-only** yang ditandatangani beberapa lembaga; perubahan meninggalkan jejak |
| Tidak ada transparansi                                           | Siapa pun bisa membaca status dan memverifikasi sendiri, tanpa izin operator               |

**Kenapa konsorsium, bukan chain publik untuk semuanya?**

- Data pemerintah dan pendidikan butuh **pihak yang jelas identitasnya** sebagai penulis (kampus, PDDikti, bank), bukan
  siapa saja.
- **Gas gratis dan tanpa token**: lembaga tidak perlu membeli kripto, dan tidak ada urusan regulasi aset kripto.
- **Finalitas langsung** setiap 2 detik: sebuah laporan atau ijazah tidak bisa "hilang" karena reorg.
- Kontrak tetap EVM, jadi bisa diperiksa dengan alat standar Ethereum.

**Kenapa tetap butuh chain publik?** Konsorsium punya satu kelemahan: kalau mayoritas validator bersekongkol, mereka
secara teori bisa menulis ulang riwayat. Hash blok yang sudah tercatat di Base Sepolia membuat penulisan ulang itu
**langsung ketahuan**, karena hash baru tidak akan cocok dengan yang sudah ditambatkan.

## 4. Arsitektur dua chain

```
 Kampus (SIAKAD)      PDDikti (Neo Feeder)      Bank        Mahasiswa (dompet di browser)
        │                     │                   │                     │
        ▼                     ▼                   ▼                     ▼
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │  KONSORSIUM ELISE  ·  Hyperledger Besu QBFT  ·  blok tiap 2 dtk  ·  gas 0    │
 │  Validator: Kemdikti · LLDIKTI · PTN · PTS   (3 dari 4 menandatangani blok)  │
 │  Kontrak: AcademicAnchor, DiplomaSBT, StudentCardRegistry, PaymentLedger,    │
 │  EducationFund, FeeSchedule, DocumentRegistry, ObjectionRegistry,            │
 │  EthereumDIDRegistry, GovernanceCouncil                                      │
 └──────────────────────────────────────────────────────────────────────────────┘
        │  anchoring-job: hash blok terbaru, tiap 5 menit
        ▼
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │  CHAIN PUBLIK  ·  Base Sepolia (L2 Ethereum)                                 │
 │  AnchorRegistry (hash blok konsorsium, tidak pernah ditimpa) + dewan publik   │
 └──────────────────────────────────────────────────────────────────────────────┘
        ▲
        │  Verifier di browser: bandingkan bukti dengan hash yang ditambatkan
 Pemberi kerja, publik, siapa saja
```

Diagram interaktif: [chain-flow](architecture/chain-flow/elise-chain-flow.html),
[anchoring-flow](architecture/anchoring-flow/elise-anchoring-flow.html).

## 5. Konsorsium Besu QBFT

### 5.1 Cara QBFT membuat blok

1. Validator bergiliran menjadi **proposer**; proposer menyusun blok dari transaksi yang masuk.
2. Validator lain memeriksa blok itu, lalu masing-masing menandatanganinya (**commit seal**).
3. Blok sah begitu **3 dari 4** validator menandatangani. Seal disimpan di `extraData` header blok.
4. Begitu sah, blok **final**: tidak ada fork, tidak ada blok yang dibatalkan.

Pembagian validator disengaja: **pemerintah (2 node) tidak bisa membuat blok tanpa minimal satu perwakilan kampus, dan
sebaliknya**. Tidak ada satu kelompok pun yang bisa menjalankan jaringan sendirian.

### 5.2 Konfigurasi node

- Penyimpanan **FOREST** (semua state historis disimpan), supaya bukti `eth_getProof` bisa dibuat untuk blok mana pun
  yang pernah ditambatkan. Mode bawaan Besu (BONSAI) hanya menyimpan ±17 menit terakhir.
- Besu membuat blok kosong tiap 2 detik, jadi timelock dewan dan jeda darurat berjalan sesuai jam nyata.
- Kunci validator di demo diturunkan dari seed publik (hanya untuk lokal). Di produksi setiap lembaga membuat kuncinya
  sendiri; hanya alamatnya yang masuk ke genesis.

### 5.3 Hash blok QBFT (detail yang membuat verifikasi di browser bisa jalan)

Di Besu QBFT, hash blok dihitung dari header dengan **daftar commit seal dikosongkan**, karena seal adalah tanda tangan
atas hash itu sendiri. `packages/stateproof` menerapkan aturan ini (`qbftHeaderHash`), sehingga browser bisa menghitung
ulang hash blok dan memulihkan siapa saja validator yang menandatanganinya. Sudah diuji terhadap blok Besu sungguhan.

## 6. Apa yang masuk chain, apa yang tidak

| Tidak pernah masuk chain                                   | Yang masuk chain                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------------ |
| Nama, NIM, NIK, tanggal lahir, alamat, email, foto         | NIM hash **ber-salt** (berbeda per konteks), komitmen NIK ber-salt |
| Nilai per mata kuliah, transkrip                           | **Merkle root** laporan semester + jumlah record                   |
| Isi ijazah dan KTM                                         | Hash kredensial, kunci penerbit, dompet pemegang, status cabut     |
| Jumlah uang, identitas pembayar                            | Hash kwitansi ber-salt, komitmen jumlah, waktu dicatat bank/kampus |
| Isi dokumen (PDF/gambar, disimpan terenkripsi AES-256-GCM) | SHA-256 dokumen                                                    |
| Teks alasan dan teks keberatan                             | Hash alasan / hash pernyataan                                      |

Salt membuat hash **tidak bisa ditebak balik**: tanpa salt-nya, orang tidak bisa menguji "apakah NIM 12345 ada di
laporan ini".

## 7. Mekanisme utama

### 7.1 Leaf ber-salt dan Merkle tree

Setiap nilai mahasiswa menjadi satu **leaf**: `keccak256(keccak256(abi.encode(nimHash, kodeMK, sks, huruf, skor,
versi)))`. Hash ganda mencegah serangan second-preimage. Semua leaf satu semester disusun menjadi **Merkle tree**
(OpenZeppelin StandardMerkleTree); hanya **root**-nya (32 byte) yang masuk chain. Dengan **Merkle proof** (beberapa
hash), satu nilai bisa dibuktikan termasuk dalam laporan tanpa membuka nilai lain. Encoding ini identik di kampus,
PDDikti, verifier, dan kontrak (`packages/hashing`, diuji paritasnya dengan Foundry).

### 7.2 Dual attestation dengan commit-reveal (`AcademicAnchor`)

1. **Kampus** menghitung root dari SIAKAD dan mengirim **segel** (`commitRoot`): hash dari root + salt rahasia.
2. **PDDikti** menghitung root sendiri dari data yang ia terima lewat Neo Feeder, lalu mengirim segelnya (`attestRoot`).
3. Setelah kedua segel masuk, keduanya **membuka** root-nya (`reveal`).
4. Root sama → **Terverifikasi** (_Verified_). Root beda → **Data berbeda** (_Data differs_), terlihat publik.

Jaminannya:

- Tidak ada pihak yang bisa **menyalin** root pihak lain, karena root baru terlihat setelah kedua segel terkunci. Segel
  PDDikti final begitu salah satu pihak sudah membuka.
- Satu alamat tidak boleh sekaligus menjadi kunci kampus dan PDDikti (`RoleConflict`).
- Setiap revisi setelah laporan pertama **wajib menyertakan alasan**; hash alasannya tercatat permanen. Riwayat tidak
  pernah ditimpa (`history`).
- Tenggat ronde (bawaan 30 hari) menunjukkan siapa yang belum bergerak.

Arti "Terverifikasi" secara tepat: laporan kampus **sama persis** dengan data yang diterima PDDikti. Ini membuktikan
laporan tidak diubah atau disembunyikan, bukan bahwa setiap nilai benar secara akademik.

### 7.3 Kredensial: ijazah, KTM, bukti nilai

- **Ijazah = SBT (ERC-5192)**, tidak bisa dipindahtangankan. Hanya bisa dicetak kalau membawa Merkle proof record
  YUDISIUM mahasiswa itu terhadap root yang **Terverifikasi**. Artinya: ijazah hanya ada untuk orang yang disepakati
  kampus **dan** PDDikti sudah lulus.
- **Verifiable Credential v2**: VC ijazah **tidak memuat nilai**; setiap mata kuliah hanya ada sebagai digest ber-salt.
  Pemegang memilih mata kuliah mana yang dibuka (**selective disclosure**); verifikator tidak tahu apa-apa tentang yang
  ditutup selain jumlahnya.
- **KTM digital** (`StudentCardRegistry`): status "aktif" dibuktikan on-chain dari laporan terverifikasi. Pemegang
  memilih field yang dibuka (bawaan: NIM dan email ditutup). Bisa diperpanjang, dicabut, atau digantikan.
- **Bukti pemegang (holder binding)**: pemeriksa memberi tantangan sekali pakai (berlaku 5 menit), mahasiswa
  menandatanganinya. Ini membuktikan yang menunjukkan ijazah memang pemiliknya, bukan sekadar orang yang memegang
  tautannya.
- Paket bukti dibawa di **fragmen URL** (`#…`), yang tidak pernah terkirim ke server.

### 7.4 Log dua penulis: uang yang tidak bisa disembunyikan

- **`PaymentLedger`**: setiap pembayaran ditulis **dua pihak**, bank (`settle`) dan kampus (`book`). Pembayaran yang
  dicatat bank tapi tidak dibukukan kampus tampil sebagai **"Tidak dibukukan kampus"**. Tidak ada fungsi ubah atau
  hapus. Refund dikonfirmasi mahasiswa dengan tanda tangan (jumlah sama → _Diterima utuh_, beda → _Diterima kurang_).
- **`EducationFund`** (KIP Kuliah dan beasiswa): otorisasi hanya dari laporan terverifikasi → bank membayar (wajib
  menyebut struk yang sudah dicatat di `PaymentLedger`, satu struk satu pencairan) → mahasiswa menandatangani jumlah
  yang diterima. Jumlah hanya disimpan sebagai komitmen hash.
- **`FeeSchedule`**: tarif resmi per prodi dan tahun, berversi, setiap perubahan dengan hash alasan; riwayat tidak
  pernah ditimpa.

### 7.5 Dokumen dan keberatan

- **`DocumentRegistry`**: notarisasi file hanya lewat SHA-256 (SK yudisium, bukti revisi, ijazah lama, dll). Siapa pun
  bisa mengecek file di browser; file tidak pernah diunggah.
- **`ObjectionRegistry`**: keberatan mahasiswa (nilai, pembayaran, dana) ditandatangani dompet mahasiswa, dijawab
  kampus, bisa dieskalasi ke PDDikti. Setiap langkah tercatat dengan waktu.

### 7.6 Identitas: DID dan alamat per konteks

- **`EthereumDIDRegistry`** (subset ERC-1056, `did:ethr`): NIK diikat ke DID mahasiswa hanya sebagai **komitmen
  ber-salt**; NIK dan salt tetap di browser mahasiswa. Relayer hanya membayar gas dan tidak bisa membuat atau mengubah
  ikatan (kontrak memeriksa tanda tangan mahasiswa).
- **Alamat terpisah per konteks** (ijazah, KTM, dana, keberatan, pembayaran, DID), diturunkan dari satu dompet. Di
  chain, ijazah, KTM, beasiswa, dan keberatan seorang mahasiswa **tidak bisa dikaitkan satu sama lain**.

### 7.7 Tata kelola (`GovernanceCouncil`)

- Dewan memegang hak admin semua kontrak; deployer melepas semua perannya setelah deploy.
- Setiap perubahan adalah **usulan publik** dengan hash alasan, lalu menunggu **timelock** (7 hari di produksi;
  batas bawahnya dikunci saat deploy dan tidak bisa diturunkan).
- Usulan hanya dari template tetap: daftarkan prodi, rotasi atau bekukan kunci kampus, beri/cabut peran bank dan
  pemberi dana, atur masa berlaku KTM, jeda.
- **Guardian** hanya bisa menjeda sementara; jeda berakhir sendiri setelah 14 hari.
- Halaman **`/transparansi`** membaca semua usulan, jeda, dan peran langsung dari chain, dan mencocokkan teks alasan
  dengan hash-nya.
- Hari ini dewan berisi satu superadmin Kemdikti; kontrak sudah mendukung dewan multipihak (mis. ≥2 pemerintah + ≥1
  kampus).

### 7.8 Anchoring ke Base Sepolia

- `anchoring-job` menyalin nomor + hash blok konsorsium terbaru ke `AnchorRegistry` di Base Sepolia, tiap 5 menit (blok
  yang hanya berisi heartbeat kosong dilewati), dan segera setelah ijazah atau KTM terbit, diperpanjang, atau dicabut.
- Anchor **tidak pernah ditimpa**; dewan publik hanya bisa memundurkan penanda `latest` setelah entri yang salah.
- Job ini tidak punya database dan tidak boleh menulis ke konsorsium.

### 7.9 Verifikasi tanpa memercayai ELISE (state proof)

Verifier publik adalah halaman statis; RPC konsorsium yang dibacanya **tidak dipercaya**. Yang dipercaya hanya dua hal:
hash blok di Base Sepolia, dan daftar validator yang dipatok di konfigurasi verifier.

1. Baca `AnchorRegistry.latest()` di Base Sepolia → nomor + hash blok konsorsium.
2. Ambil header blok itu dari konsorsium, hitung ulang hash-nya di browser. Harus sama → `stateRoot` terkunci.
3. `eth_getProof`: telusuri Merkle-Patricia trie dari `stateRoot` ke storage kontrak, lalu ke nilai slot catatan
   (ijazah, KTM, laporan, kwitansi, dana, dokumen).
4. Periksa commit seal QBFT: ≥3 dari 4 validator yang dipatok harus menandatangani.
5. Bandingkan dengan jawaban RPC biasa: sama → **Terverifikasi**; catatan lebih baru dari anchor terakhir →
   **Terverifikasi, menunggu anchor**; bertentangan → **gagal**.

RPC konsorsium yang dibuka untuk publik juga dibatasi ketat: hanya bacaan yang dipakai verifier, tanpa `eth_getLogs`,
tanpa isi transaksi, dan data pembayaran/dana hanya bisa dibaca dengan hash ber-salt yang dimiliki pemegang kwitansi.

## 8. Daftar kontrak

| Kontrak               | Chain      | Fungsi singkat                                                     |
| --------------------- | ---------- | ------------------------------------------------------------------ |
| `GovernanceCouncil`   | keduanya   | Admin semua kontrak; usulan publik + timelock                      |
| `AcademicAnchor`      | konsorsium | Dual attestation commit-reveal; registri prodi, kunci kampus, jeda |
| `DiplomaSBT`          | konsorsium | Ijazah ERC-5192 yang dijamin record YUDISIUM terverifikasi         |
| `StudentCardRegistry` | konsorsium | KTM digital: hash kartu, pemegang, masa berlaku, pencabutan        |
| `PaymentLedger`       | konsorsium | Log pembayaran bank ↔ kampus dan refund, append-only               |
| `EducationFund`       | konsorsium | Beasiswa dari otorisasi sampai tanda tangan penerima               |
| `FeeSchedule`         | konsorsium | Tarif resmi berversi                                               |
| `DocumentRegistry`    | konsorsium | Notarisasi SHA-256 dokumen                                         |
| `ObjectionRegistry`   | konsorsium | Keberatan mahasiswa yang ditandatangani                            |
| `EthereumDIDRegistry` | konsorsium | DID (ERC-1056 subset, EIP-712) dan komitmen NIK                    |
| `AnchorRegistry`      | publik     | Hash blok konsorsium, tidak pernah ditimpa                         |

## 9. Batasan yang perlu dikatakan terbuka

- 4 validator masih berjalan di **satu server** (Docker) di demo; produksi butuh node di tiap lembaga, permissioning
  node, dan TLS.
- Tata kelola hari ini **satu superadmin** Kemdikti: penyalahgunaan **terdeteksi** (usulan publik, timelock 7 hari,
  `/transparansi`), belum **dicegah**.
- Base Sepolia adalah **testnet**; finalitas anchor mengikuti testnet itu.
- Catatan yang ditulis setelah anchor terakhir bersandar pada ≥2/3 validator sampai anchor berikutnya (maks. ±5 menit).
- Daftar validator yang dipatok verifier harus diperbarui manual bila validator berganti.
- Roadmap (OUTLINE slide 14): akses khusus lembaga yang lolos KYB lewat plugin permissioning Besu, zk-KYC dengan
  nullifier, TEE untuk mencari record yang berbeda, satu jaringan per sektor dengan anchor bersama, anchor kedua
  (Ethereum L1 / OpenTimestamps).

---

## 10. Teks siap pakai untuk landing page

Kata status mengikuti [istilah.md](istilah.md): _Verified / Terverifikasi_, _Data differs / Data berbeda_.

### Judul bagian

- **EN:** Two chains. No single party in control.
- **ID:** Dua chain. Tidak ada satu pihak pun yang memegang kendali.

### Paragraf pembuka

- **EN:** ELISE records academic and payment data on a consortium blockchain run jointly by the ministry, the regional
  office, and public and private universities. Only fingerprints of the data go on-chain: never names, ID numbers,
  grades or amounts. Every few minutes the network's latest block is pinned to a public blockchain, so its history
  can't be rewritten without everyone seeing it.
- **ID:** ELISE mencatat data akademik dan pembayaran di blockchain konsorsium yang dijalankan bersama oleh
  kementerian, LLDIKTI, serta perwakilan kampus negeri dan swasta. Yang masuk ke chain hanya sidik jari data: tidak
  pernah nama, NIK, NIM, nilai, atau jumlah uang. Setiap beberapa menit, blok terbaru jaringan ini ditambatkan ke
  blockchain publik, sehingga riwayatnya tidak bisa ditulis ulang tanpa diketahui semua orang.

### Kartu fitur (4)

| #   | EN judul                 | EN isi                                                                                                                                                                                               | ID judul                    | ID isi                                                                                                                                                                               |
| --- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Run by four institutions | Kemdikti, LLDIKTI, a public and a private university each run a validator. Every block needs 3 of 4 signatures, so government can't act without a campus, and a campus can't act without government. | Dijalankan empat lembaga    | Kemdikti, LLDIKTI, perwakilan PTN dan PTS masing-masing menjalankan validator. Setiap blok butuh 3 dari 4 tanda tangan: pemerintah tidak bisa bergerak tanpa kampus, dan sebaliknya. |
| 2   | Proofs, not data         | Grades, IDs and amounts stay at their source. The chain holds only salted hashes and Merkle roots that can't be reversed.                                                                            | Bukti, bukan data           | Nilai, identitas, dan jumlah uang tetap di sumbernya. Chain hanya menyimpan hash ber-salt dan Merkle root yang tidak bisa ditebak balik.                                             |
| 3   | Two parties, one truth   | The campus and PDDikti each seal their own fingerprint of a semester before either can see the other's. Same fingerprint: Verified. Different: Data differs, in public.                              | Dua pihak, satu kebenaran   | Kampus dan PDDikti masing-masing menyegel sidik jari laporan semester sebelum bisa melihat milik pihak lain. Sama: Terverifikasi. Beda: Data berbeda, terlihat publik.               |
| 4   | Pinned to a public chain | Block fingerprints are anchored to Base, a public Ethereum network. Rewriting history would break the match, and anyone can check it.                                                                | Ditambatkan ke chain publik | Sidik jari blok ditambatkan ke Base, jaringan Ethereum publik. Menulis ulang riwayat akan membuatnya tidak cocok, dan siapa pun bisa mengeceknya.                                    |

### "How it works" (5 langkah)

| #   | EN                                                                         | ID                                                                             |
| --- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 1   | The campus seals the semester's fingerprint from its academic system.      | Kampus menyegel sidik jari laporan semester dari SIAKAD.                       |
| 2   | PDDikti seals its own fingerprint from the data it received.               | PDDikti menyegel sidik jarinya sendiri dari data yang ia terima.               |
| 3   | Both open their seals: same means Verified, different means Data differs.  | Keduanya membuka segel: sama berarti Terverifikasi, beda berarti Data berbeda. |
| 4   | Diplomas and student cards can only be issued from Verified reports.       | Ijazah dan KTM hanya bisa terbit dari laporan yang Terverifikasi.              |
| 5   | Anyone checks a credential in their own browser against the public anchor. | Siapa pun mengecek kredensial di browsernya sendiri terhadap anchor publik.    |

### Angka untuk strip statistik

- **EN:** 4 validators · 3-of-4 to seal a block · 2-second blocks · 0 personal data on-chain · 11 smart contracts
- **ID:** 4 validator · 3 dari 4 untuk menyegel blok · blok tiap 2 detik · 0 data pribadi di chain · 11 smart contract

### FAQ

**Is there a token? / Apakah ada token?**

- **EN:** No. The consortium runs with zero gas fees, so institutions never need to buy cryptocurrency.
- **ID:** Tidak. Konsorsium berjalan tanpa biaya gas, jadi lembaga tidak perlu membeli kripto.

**Can the validators change the records? / Bisakah validator mengubah catatan?**

- **EN:** Not silently. Every block needs 3 of 4 validators, and block fingerprints are pinned to a public chain. A
  rewritten history no longer matches the pinned fingerprint, and every verifier sees the mismatch.
- **ID:** Tidak diam-diam. Setiap blok butuh 3 dari 4 validator, dan sidik jari blok ditambatkan ke chain publik.
  Riwayat yang ditulis ulang tidak akan cocok lagi, dan setiap verifikator melihat ketidakcocokannya.

**Do I have to trust ELISE's servers? / Apakah saya harus percaya server ELISE?**

- **EN:** No. Verification runs in your browser. It recomputes the block fingerprint, walks the storage proof, and
  checks the validators' signatures itself. The only things it trusts are the public anchor and the published list
  of validators.
- **ID:** Tidak. Verifikasi berjalan di browser Anda: menghitung ulang sidik jari blok, menelusuri bukti storage, dan
  memeriksa tanda tangan validator sendiri. Yang dipercaya hanya anchor publik dan daftar validator yang dipublikasikan.

**Is my personal data on the blockchain? / Apakah data pribadi saya ada di blockchain?**

- **EN:** No. Only salted fingerprints. Your name, ID number, grades and payments stay with the institution that holds
  them, and you choose what to reveal.
- **ID:** Tidak. Hanya sidik jari ber-salt. Nama, NIK, nilai, dan pembayaran tetap di lembaga yang memegangnya, dan Anda
  yang memilih apa yang dibuka.

**What if a key is lost or misused? / Bagaimana kalau kunci hilang atau disalahgunakan?**

- **EN:** The governance council can rotate or suspend a campus key through a public proposal with a 7-day waiting
  period. A guardian can pause the network in an emergency, and the pause ends by itself.
- **ID:** Dewan tata kelola bisa merotasi atau membekukan kunci kampus lewat usulan publik dengan masa tunggu 7 hari.
  Guardian bisa menjeda jaringan saat darurat, dan jeda itu berakhir sendiri.

### Glosarium singkat (untuk tooltip)

| Istilah            | EN                                                                             | ID                                                                                    |
| ------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Consortium chain   | A blockchain run by a known group of institutions                              | Blockchain yang dijalankan sekelompok lembaga yang identitasnya jelas                 |
| QBFT               | A consensus where a block is final once 2/3 of validators sign it              | Konsensus: blok final begitu 2/3 validator menandatanganinya                          |
| Validator          | An institution's node that checks and signs blocks                             | Node milik lembaga yang memeriksa dan menandatangani blok                             |
| Hash / fingerprint | A short code computed from data; any change gives a different code             | Kode pendek hasil hitungan data; perubahan sekecil apa pun menghasilkan kode lain     |
| Salt               | A random value mixed in so a hash can't be guessed back                        | Nilai acak yang dicampurkan supaya hash tidak bisa ditebak balik                      |
| Merkle root        | One fingerprint for a whole dataset; one record can be proven without the rest | Satu sidik jari untuk seluruh data; satu record bisa dibuktikan tanpa membuka sisanya |
| Commit-reveal      | Seal first, open later, so nobody can copy the other side                      | Segel dulu, buka kemudian, supaya tidak ada yang bisa menyalin pihak lain             |
| SBT                | A non-transferable token, used here for diplomas                               | Token yang tidak bisa dipindahtangankan, dipakai untuk ijazah                         |
| Anchor             | A block fingerprint copied to a public chain as a witness                      | Sidik jari blok yang disalin ke chain publik sebagai saksi                            |
| State proof        | A cryptographic proof that a record is in a specific block                     | Bukti kriptografis bahwa sebuah catatan ada di blok tertentu                          |
