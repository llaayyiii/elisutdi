> Catatan publikasi, 22 November 2026: paket belum ditemukan di registry npm publik. Gunakan petunjuk build dari repositori. Contoh instalasi global di README sumber berikut belum berlaku.

# @elise/cli

> Command Line Interface resmi untuk verifikasi kredensial akademik terdesentralisasi ELISE, integrasi Konsorsium EVM (Besu QBFT), pembuktian Merkle Tree & Dual Attestation, serta Anchoring ke chain publik (Base Sepolia).

## Fitur Utama

- **Verifikasi Kredensial Akademik (`elise verify`)**:
  - Verifikasi ijazah digital format W3C Verifiable Credentials (VC v2).
  - Validasi paket diploma `.elise` (termasuk selective course disclosures dan bukti kelulusan Yudisium).
  - Verifikasi Kartu Tanda Mahasiswa (KTM), transkrip nilai, dan kwitansi pembayaran.
- **Kriptografi & Kanonikal Hash (`elise hash`)**:
  - Perhitungan SHA-256 dan Keccak-256 dokumen.
  - Perhitungan canonical Merkle leaf dual attestation sesuai spesifikasi kampus dan LLDIKTI/PDDikti.
- **W3C Decentralized Identifier (`elise did`)**:
  - Inspeksi dan validasi identitas `did:ethr`.
  - Pembuatan string DID dari alamat Ethereum/EVM.
- **Validasi Merkle Proof (`elise proof`)**:
  - Pengujian integritas data terhadap Merkle root konsorsium.
- **Anchoring & Trust-Minimized Stateproof (`elise anchor`)**:
  - Pemantauan status anchor konsorsium di `AnchorRegistry` Base Sepolia.
  - Pembuktian storage kontrak konsorsium menggunakan `eth_getProof` terhadap header blok yang ter-anchor.
- **Pemantauan Node Jaringan (`elise node`)**:
  - Pengecekan status Besu QBFT dan Base Sepolia (head block, peers, consensus).

## Instalasi

### Global via npm

```bash
npm install -g @elise/cli
```

### Di dalam repositori monorepo

```bash
pnpm --filter @elise/cli build
node packages/cli/dist/cli.js --help
```

## Penggunaan

### 1. Verifikasi Kredensial

```bash
# Verifikasi paket ijazah atau kredensial W3C VC
elise verify ./ijazah.elise
elise verify ./diploma-vc.json
```

### 2. Hitung Hash Dokumen atau Merkle Leaf

```bash
# Hitung hash kanonikal berkas
elise hash ./transkrip.pdf
elise hash ./grade-record.json
```

### 3. Inspeksi atau Buat Identitas DID

```bash
# Buat did:ethr dari alamat EVM
elise did create 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955

# Inspeksi format did:ethr
elise did inspect did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955
```

### 4. Validasi Merkle Proof

```bash
elise proof ./merkle-proof.json
```

### 5. Cek Status Anchor dan Stateproof

```bash
# Cek blok konsorsium terakhir yang ter-anchor di Base Sepolia
elise anchor status

# Buktikan storage slot kontrak menggunakan eth_getProof
elise anchor prove 0xContractAddress 0x0000000000000000000000000000000000000000000000000000000000000008
```

### 6. Cek Status Node Jaringan

```bash
elise node status
```

### 7. Pengaturan Konfigurasi

```bash
# Lihat konfigurasi saat ini
elise config

# Ubah RPC konsorsium atau public network
elise config consortiumRpc http://127.0.0.1:8545
elise config publicRpc https://sepolia.base.org
```

## Publikasi ke Registri npm

Sebelum mempublikasikan paket ke registri npm publik, jalankan build dan pemeriksaan audit pra-publikasi:

```bash
# 1. Pindah ke direktori paket CLI
cd packages/cli

# 2. Pastikan build dan audit tarball berhasil
pnpm build
pnpm pack:check

# 3. Publikasikan paket ke npm publik
npm publish --access public
```

Skrip `prepack` pada `package.json` akan otomatis mem-bundle ulang binary `dist/cli.js` dan memvalidasi integritas paket sebelum diunggah ke npm.

## Keamanan

- **Zero Command Injection**: Pemanggilan proses eksternal menggunakan argument vector terisolasi tanpa eksekusi shell mentah.
- **Strict Path Validation**: Validasi path direktori mencegah serangan path traversal (`../`).
- **Secure File Permissions**: Berkas konfigurasi lokal di `~/.config/elise/` dilindungi dengan mode permission POSIX `0o700` dan `0o600`.
- **Pre-publish Auditing**: Skrip `pack:check` memverifikasi tarball npm agar bebas dari rahasia atau berkas pengujian.

## Lisensi

MIT
