# apps/verifier

Verifikasi publik tanpa login untuk HR, BKN, pemberi beasiswa, dan siapa saja: bukti nilai, ijazah (selective disclosure), dokumen kampus, kwitansi (pembayaran, refund, penerimaan dana), dan KTM digital.

- Berjalan **penuh di browser**. Paket bukti ada di fragmen URL (`#…`), yang tidak pernah dikirim browser ke server; berkas dokumen di-hash lokal dan tidak diunggah.
- **Tidak ada server ELISE untuk verifikasi.** Halaman hanya menghubungi RPC konsorsium dan RPC jaringan publik yang tertulis di `config.json`; penjelasan opsional untuk HR (`explainUrl`) hanya dipanggil bila tombolnya ditekan. Tanpa analitik, font eksternal, atau CDN.
- Catatan di balik setiap jenis bukti (ijazah, KTM, laporan nilai, pembayaran/refund/pencairan dana, catatan berkas) dibuktikan dengan `@elise/stateproof` (`eth_getProof`) terhadap blok yang di-anchor di jaringan publik, jadi RPC konsorsium tidak perlu dipercaya. Commit seal QBFT blok itu diperiksa terhadap validator yang dipatok di `config.json`; catatan yang ditulis setelah anchor terakhir dibuktikan di blok terbaru yang ditandatangani ⌈2n/3⌉ validator (tetap kuning, dengan baris "Sealed by 3 of 4 consortium validators, awaiting public anchor").
- Di bawah setiap hasil ada daftar **How this was checked / Cara pemeriksaannya** (`src/lib/how.ts`): tanda tangan penerbit terhadap kunci di chain atau bukti Merkle atau sidik jari yang dihitung di browser, bukti state di blok N, anchor di Base Sepolia (dengan tautan transaksinya), dan tanda tangan validator blok itu ("Seal check not applicable (development chain)" di anvil).
- Semua keputusan ada di `packages/credentials`; aplikasi ini hanya I/O dan tampilan.

## Halaman

| Halaman              | Isi fragmen                             | Yang diperiksa                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                  | (opsional)                              | tiga pintu masuk + kolom "tempel tautan" yang mengenali bukti nilai atau ijazah                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `/nilai/#<paket>`    | paket nilai `encodeGradePackage`        | leaf dihitung ulang dari record (`@elise/hashing`), proof dicocokkan ke root yang pernah dikirim kampus dan diperiksa PDDikti, ke `alignedRoot` sekarang, dan `AcademicAnchor.verifyRecord`; status semester Terverifikasi / Data berbeda / Menunggu pemeriksaan (glosarium `@elise/credentials/labels`); hasil: sesuai, sudah direvisi, belum disepakati, atau tidak terbukti                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/ijazah/#<paket>`   | tautan ijazah v3 `encodeDiplomaPackage` | `readDiplomaLink` (bangun ulang VC dari tautan + catatan token) + `verifyDiplomaPackage`: penerbit, tercatat dan tidak dicabut, kelulusan sesuai laporan yang disepakati, semua semester sumber disepakati, pemegang, setiap MK yang dibuka; catatan untuk kunci yang sudah dirotasi, laporan yang direvisi kemudian, dan token yang belum tercakup anchor. Lalu `proveCredential`: "Terbukti dari jaringan publik" (nomor blok di rincian teknis), menunggu anchor, atau berbeda. Judul hijau "asli dan berlaku" hanya setelah terbukti; sebelum itu kuning "Terverifikasi — menunggu anchor"                                                                                                                                                                                                                                                                                              |
| `/dokumen/`          | -                                       | SHA-256 berkas dengan `crypto.subtle`, `DocumentRegistry.recordsOf(hash)`: setiap catatan (kampus/prodi, jenis, waktu, dicabut), tanda bila lebih dari satu prodi mencatat berkas yang sama                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `/kwitansi/#<paket>` | paket kwitansi `encodeKwitansi`         | hash struk (`receiptHash` v2) dihitung ulang di browser dari isi kwitansi, lalu `PaymentLedger.entry`/`refund` dibaca langsung: dibayar bank ✔/✘ (kapan), dibukukan kampus ✔/✘ (kapan; "belum dibukukan kampus" adalah tanda pembayaran yang disembunyikan), jenis biaya, status refund; kwitansi refund juga mencocokkan komitmen jumlah; bukti penerimaan dana membaca `EducationFund.disbursement` (NIM ber-salt, nama dana, komitmen jumlah, ACKNOWLEDGED/DISPUTED). Field yang diubah → "tidak terbukti". Butuh `payments` dan `fund` di `config.json`                                                                                                                                                                                                                                                                                                                                 |
| `/ktm/#<paket>`      | paket KTM `encodeCardPackage`           | `readCardChain` + `verifyCardPackage`: kartu disusun ulang dari paket dan catatan `StudentCardRegistry` (prodi, kunci penerbit, dompet), hash-nya dibandingkan dengan `cardHash` dan tanda tangannya dengan kunci penerbit (asli atau PALSU), lalu status dari chain: AKTIF, KEDALUWARSA, DICABUT (hash alasan), DIGANTIKAN (kartu pengganti), semester laporan yang mendasarinya, dan data yang dibuka pemegang. Catatan kartu juga dibuktikan dengan `proveCard` di blok terakhir yang di-anchor ke chain publik (seperti ijazah): kartu yang terbit setelah anchor terakhir ditandai belum tersalin, pencabutan yang sudah ter-anchor tidak bisa disembunyikan RPC konsorsium (yang ditutup hanya disebut namanya). **Cocokkan foto**: pemeriksa memilih berkas foto dari pemegang, SHA-256-nya dihitung di browser dan dibandingkan dengan field `foto`. Butuh `cards` di `config.json` |

Bukti dengan jenis yang berbeda dari halamannya tetap dibuka sebagai jenis yang benar (mis. tautan ijazah di `/nilai/`).

## Build

```sh
pnpm install
pnpm build:verifier                      # vite build → apps/verifier/dist
pnpm --filter @elise/verifier dev        # dev server Vite
pnpm --filter @elise/verifier test       # unit test logika halaman (rute, config, teks penjelasan, format)
```

Hasil build memakai path relatif (`base: './'`), jadi bisa dipasang di root domain maupun di subfolder.

## config.json

Dibaca saat halaman dibuka dari folder yang sama dengan `index.html`, bukan ditanam saat build. Satu build bisa dipakai untuk jaringan mana pun.

```json
{
  "consortiumRpc": "https://rpc.konsorsium.example",
  "consortiumChainId": 910001,
  "publicRpc": "https://sepolia.base.org",
  "publicChainId": 84532,
  "sbt": "0x…",
  "anchor": "0x…",
  "documents": "0x…",
  "cards": "0x…",
  "anchorRegistry": "0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1",
  "publicName": "Base Sepolia",
  "publicExplorer": "https://sepolia.basescan.org",
  "portalUrl": "https://portal.example",
  "programs": [{ "programId": "0x…", "campus": "Kampus Simulasi A", "prodi": "S1 Informatika" }],
  "validators": [
    { "address": "0x83d7E5aE50587F6DCc8b649260EAD88651F42BD6", "name": "Kemdikti" },
    { "address": "0xB61286a8003364e2EE4A9E7b19fA055706afC83C", "name": "LLDIKTI" },
    { "address": "0x7Dce2803B7CcA27C5877993cDfbe9a3D164Faaa2", "name": "PTN" },
    { "address": "0x31dcc473c6285310A2a89c2a8E5d126527395Ab0", "name": "PTS" }
  ]
}
```

`validators` opsional: validator QBFT konsorsium beserta lembaganya, disalin dari `docs/deployments/consortium/validators.json` (`pnpm verifier:config` melakukannya bila `chainId` file itu sama dengan chain konsorsium; `--validators <file>` atau `--no-validators` untuk mengubahnya; `pnpm demo -- --consortium besu` juga). Segel blok hanya dicocokkan dengan daftar ini, tidak pernah dengan daftar dari RPC. Tanpa daftar (anvil) segel tidak diperiksa dan tidak ada bukti dari blok yang belum di-anchor.

`publicName` dan `publicExplorer` opsional: bila ada, bukti ijazah dan KTM yang cocok menampilkan "Tercatat di Base Sepolia pada blok #N" dengan tautan ke transaksi anchor di explorer. Transaksinya dicari dari event `Anchored` di sekitar waktu `anchoredAt` (jendela `eth_getLogs` ≤ 200 blok, batas `sepolia.base.org`); bila RPC menolak, tautan menuju halaman event `AnchorRegistry`. Bukti itu sendiri hanya butuh `eth_call` di chain publik; `eth_getProof` ke RPC konsorsium.

`explainUrl` opsional: alamat `services/ai-assistant`. Bila ada, setiap hasil (ijazah, nilai, KTM, kwitansi, dokumen) punya tombol **Explain this result** (**Jelaskan hasil ini**) untuk pemberi kerja, dalam bahasa halaman: browser mengirim hanya hasil terstruktur (jenis bukti, hasil, pemeriksaan lolos/gagal, tanggal, nama lembaga penerbit; `src/lib/explain-facts.ts`) ke `POST /public/verification/explain`, tidak pernah nama, NIM, nilai, jumlah uang, paket, atau sidik jari berkas. Verifikasinya sendiri tetap penuh di browser; tanpa `explainUrl` tombol tidak tampil, dan bila layanan tidak bisa dihubungi halaman menampilkan templat dwibahasa yang sama. Origin verifier harus ada di `VERIFIER_ORIGINS` layanan itu. `pnpm demo` mengisinya.

`portalUrl` opsional: bila ada, footer menautkan halaman publik `<portalUrl>/transparansi` (keputusan tata kelola dan alasannya); `pnpm demo` mengisinya bila portal ikut berjalan.

Tulis dari hasil `Deploy.s.sol` (`contracts/deployments/consortium-<id>.json` dan `public-<id>.json`):

```sh
pnpm verifier:config -- --consortium-rpc https://rpc.konsorsium.example --public-rpc https://sepolia.base.org \
  [--consortium contracts/deployments/consortium-<id>.json] [--public contracts/deployments/public-<id>.json] \
  [--names nama-prodi.json] [--explain-url https://ai.example] [--out apps/verifier/dist/config.json]
# chain publik Base Sepolia: --public base-sepolia (RPC, nama, explorer dari docs/deployments/base-sepolia.json)
pnpm verifier:config -- --consortium-rpc https://rpc.konsorsium.example --public base-sepolia --out apps/verifier/dist/config.json
```

- Tanpa `--consortium` / `--public`, dipakai satu-satunya file `consortium-*.json` / `public-*.json` di `contracts/deployments`.
- `--names` berisi `{"KSA/S1-INFORMATIKA": {"campus": "…", "prodi": "…"}}`; tanpa itu nama diturunkan dari kode prodi.
- Default `--out` adalah `apps/verifier/public/config.json` (ikut tersalin saat build, di-ignore git).
- RPC yang ditulis harus bisa diakses browser publik dan mengizinkan CORS. Halaman menolak RPC yang melayani chain id berbeda dari `config.json`.

## Deploy statis

1. `pnpm build:verifier`
2. Tulis `config.json` ke `apps/verifier/dist/` (perintah di atas dengan `--out`).
3. Unggah isi `dist/` ke hosting statis mana pun (Nginx, S3/R2, GitHub Pages, IPFS). Tidak perlu aturan rewrite: setiap halaman punya `index.html` sendiri.
4. Sajikan lewat **HTTPS**: `crypto.subtle` untuk halaman dokumen hanya tersedia di konteks aman (atau `localhost`).

## Tes end-to-end

`tests/e2e/test/diploma.test.ts` skenario b2 mem-build aplikasi ini, menulis `config.json` untuk anvil yang sedang berjalan, menyajikannya dengan server statis di port bebas, lalu membukanya di Chromium headless: ijazah sah dengan bukti jaringan publik, ijazah dengan nilai yang diubah gagal, bukti nilai dari `GET /proof` terverifikasi lalu gagal setelah diubah, dan dokumen yang dicatat dua prodi ditandai.

## Bahasa di halaman

## Bahasa

English bawaan, Indonesia kedua. `?lang=en|id` menang, lalu pilihan yang tersimpan (`localStorage`, kunci `elise-verifier-lang`), lalu English. Tombol EN/ID di bilah atas mengganti bahasa dan mengingatnya. Semua teks dari `src/lib/messages/en.ts` dan `id.ts` (kunci sama, dicek `tsc` dan `test/i18n.test.ts`); rincian pemeriksaan dari `@elise/credentials` (`verify*(…, locale)`, `credentialErrorText`), status dari `termLabel` di glosarium. Angka dan tanggal per bahasa (en-US / id-ID, Asia/Jakarta).

Teks utama memakai bahasa sehari-hari (status dari glosarium `@elise/credentials/labels`, lihat `docs/istilah.md`): "tercatat di jaringan ELISE", "sidik jari data", "ijazah digital", "dompet digital", "identitas digital". Nama kontrak, alamat, hash, nomor blok, dan DID hanya muncul di "Rincian teknis" setiap pemeriksaan (`tech` pada hasil `verifyCardPackage`, `verifyGradePackage`, `verifyKwitansi`) dan di "Detail teknis" di bawah hasil.

Setiap jenis bukti baru tampil hijau setelah catatannya terbukti di blok yang di-anchor ke jaringan publik; sebelumnya (bukti belum tersedia, atau catatan ditulis setelah anchor terakhir) judulnya kuning "Terverifikasi — menunggu anchor" / "Verified — awaiting anchor", dan bila blok yang ditandatangani kuorum validator mendukungnya, subjudulnya "Ditandatangani 3 dari 4 validator konsorsium, menunggu anchor ke jaringan publik". Bila blok yang di-anchor bertentangan dengan jawaban RPC (pencabutan atau catatan yang disembunyikan, riwayat laporan yang diubah) hasilnya merah "Jangan percayai …".
