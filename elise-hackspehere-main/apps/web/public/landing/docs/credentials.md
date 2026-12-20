# packages/credentials

Ijazah digital ELISE: VC v2 dengan selective disclosure, paket untuk QR/tautan, KTM digital, helper `did:ethr`, bukti satu nilai, pemeriksaan dokumen, kwitansi pembayaran dan bukti penerimaan dana, dan keputusan verifikator. **Browser-safe, tanpa kunci.**

## Isi VC v2

VC yang ditandatangani kampus **tidak memuat nilai**. Setiap mata kuliah hanya hadir sebagai digest ber-salt (`courseDigests`), ditambah `courseCount`, `credits`, `gpa`, dan blok `elise`:

| Field `elise`             | Isi                                                                      |
| ------------------------- | ------------------------------------------------------------------------ |
| `programId`, `semesterId` | prodi dan semester yudisium                                              |
| `sourceRoot`              | root yang terverifikasi semester yudisium (= `sourceRoot` di DiplomaSBT) |
| `subject`                 | nimHash ber-salt dari record YUDISIUM yang diperiksa `DiplomaSBT.mint`   |
| `sources[]`               | per semester asal nilai: `{semesterId, root, nimHash}`                   |

Mata kuliah yang dibuka pemegang dibawa sebagai _disclosure_: record laporan, judul MK, salt, dan Merkle proof terhadap root semester itu. Verifikator mengecek setiap nilai yang dibuka terhadap laporan yang disepakati kampus dan PDDikti, dan tidak tahu apa-apa tentang MK yang ditutup selain jumlahnya.

## Ekspor

| Ekspor                                                                                                                      | Isi                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DiplomaVC`, `ReportRecord`, `DiplomaSource`                                                                                | tipe VC v2                                                                                                                                                                 |
| `canonicalJson`, `vcHash`, `unsignedOf`                                                                                     | JSON kanonik (kunci terurut), hash yang ditandatangani dan dicetak sebagai `credentialHash`                                                                                |
| `withProof`, `recoverIssuer`                                                                                                | pasang tanda tangan EIP-191 atas `vcHash` / pulihkan alamat penandatangan                                                                                                  |
| `toReportRecord`, `recordLeaf`, `disclosureDigest`, `checkDisclosure`, `verifyMerkle`                                       | selective disclosure; `verifyMerkle` = `MerkleProof.verify` OpenZeppelin (pasangan terurut), bisa terhadap root historis                                                   |
| `didOf`, `addressOfDid`, `sameAddress`                                                                                      | `did:ethr:<alamat>`                                                                                                                                                        |
| `DiplomaPackage`, `selectDisclosures`, `encodeDiplomaPackage`, `decodeDiplomaPackage`, `diplomaPackageOf`, `DIPLOMA_VC_*`   | paket pemegang `{v: 2, tokenId, vc, disclosures, graduation}`; tautan v3 ringkas di fragment URL (`#…`, tidak pernah terkirim ke server), lihat di bawah                   |
| `verifyDiplomaPackage(pkg, reads)`                                                                                          | fungsi murni: dari nilai on-chain yang sudah diambil, kembalikan hasil per pemeriksaan                                                                                     |
| `@elise/credentials/reads`: `readDiplomaLink(client, {sbt, anchor}, shared)`                                                | baca token (`credential`, `ownerOf`), bangun ulang paket dengan `diplomaPackageOf`, lalu pembacaan konsorsium yang dibutuhkan `verifyDiplomaPackage` (viem `PublicClient`) |
| `GradePackage`, `gradePackageFromProof`, `encodeGradePackage`, `decodeGradePackage`, `verifyGradePackage`                   | bukti satu nilai (lihat di bawah)                                                                                                                                          |
| `@elise/credentials/reads`: `readGradeChain(client, {anchor}, pkg)`                                                         | `status`, `alignedRoot`, `history`, dan `verifyRecord` untuk prodi/semester paket                                                                                          |
| `sha256Hex`, `DOCUMENT_KINDS`, `documentKindLabel`, `assessDocument`                                                        | pemeriksaan dokumen (lihat di bawah)                                                                                                                                       |
| `@elise/credentials/reads`: `readDocumentRecords(client, {documents}, sha256)`                                              | `DocumentRegistry.recordsOf`                                                                                                                                               |
| `KwitansiPackage`, `encodeKwitansi`, `decodeKwitansi`, `verifyKwitansi`, `paymentReceipt`, `refundReceiptOf`, `kwitansiKey` | kwitansi pembayaran, kwitansi refund, dan bukti penerimaan dana (lihat di bawah)                                                                                           |
| `@elise/credentials/reads`: `readKwitansiChain(client, {payments, fund}, pkg)`                                              | `PaymentLedger.entry` + `refund`, atau `EducationFund.disbursement` + nama dana                                                                                            |

Paket tidak membawa alamat kontrak: verifikator memakai jaringan yang ia percayai sendiri.

## Bukti pemegang (`holder.ts`)

Tautan ijazah/KTM bisa ditunjukkan siapa pun yang memilikinya. Pemeriksa membuat permintaan (`newHolderChallenge`: asal pemeriksa atau `api:<organisasi>`, jenis + nomor kredensial, alamat pemegang yang terbukti di chain, nonce 128 bit, `issuedAt`, kedaluwarsa 5 menit), dikodekan pendek sebagai `ELISE-HC1.<base64url>` (`encodeHolderChallenge` / `decodeHolderChallenge`, juga dari tautan portal `?tantangan=`). Mahasiswa menandatangani `holderTypedData` (EIP-712, domain `ELISE holder proof` v1, chain id konsorsium, DiplomaSBT/StudentCardRegistry sebagai `verifyingContract`) dengan kunci konteks `diploma`/`card`; jawabannya `ELISE-HR1.<nonce ‖ tanda tangan>` (`encodeHolderResponse`). `checkHolderProof` memulihkan penanda tangan dengan domain milik pemeriksa sendiri dan mengembalikan `confirmed` atau `HolderReason` (`wrongSigner`, `expired`, `wrongChain`, `wrongContract`, `wrongCredential`, `holderChanged`, …); `holderChallengeBook` (halaman verifier: nonce yang diterbitkan dan yang sudah dijawab) dan `HolderReplayGuard` (verify-api) menolak nonce asing dan pemakaian ulang. `holderReasonText` memberi kalimatnya (id/en). Bukti nilai sengaja tidak terikat ke pemegang (lihat `docs/features.md`).

## Tautan ijazah (v3)

`encodeDiplomaPackage(pkg)` menghasilkan `<base64url(JSON teks pendek)>.<base64url(byte mentah)>`: nama, gelar, IPK, SKS, judul dan nilai MK yang dibuka sebagai teks; tanda tangan, digest MK, root dan nimHash semester sumber, salt, dan Merkle proof sebagai byte. Yang bisa dibaca verifikator dari `DiplomaSBT.credential`/`ownerOf` (kunci penerbit, dompet pemegang, prodi, semester yudisium beserta root dan subjeknya) dan yang sama di setiap ijazah ELISE (`@context`, `type`, jenis tanda tangan, kode `YUDISIUM`) tidak ikut. `diplomaPackageOf(shared, token)` membangun ulang VC yang persis ditandatangani kampus, sehingga perubahan apa pun di tautan mengubah hash VC. Tanpa MK dibuka, tautan sekitar 1.100 karakter; setiap MK yang dibuka menambah salt dan Merkle proof-nya (sekitar 300–500 karakter, tergantung besar laporan). Tautan v2 lama tidak dikenali lagi.

## `verifyDiplomaPackage`

Masukan: paket + `{credential, owner, programIssuer, histories[], anchored?}`. Hasil: `{valid, outcome, provisional, vcHash, checks[], disclosures[], hiddenCourses}`; `valid` berarti tidak ada pemeriksaan `fail` (`warn` boleh). `outcome`: `valid` hanya bila juga terbukti di blok yang di-anchor (`anchored` _ok_); `provisional` (`provisional: true`, "Terverifikasi — menunggu anchor") bila tidak ada yang gagal tetapi bukti anchor tidak diberikan, tidak tersedia, atau token lebih baru dari anchor terakhir; selain itu `revoked`, `notFound`, atau `invalid`. `verifyCardPackage` juga mengembalikan `provisional`: kartu `aktif` yang catatannya belum terbukti di blok yang di-anchor.

| Pemeriksaan      | Gagal bila                                                                                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------------- |
| `found`          | token tidak ada (pemeriksaan lain tidak dijalankan)                                                                   |
| `issuer`         | tanda tangan VC / `issuer.id` bukan kunci yang tercatat mencetak SBT                                                  |
| `issuerCurrent`  | _warn_: kunci prodi sudah dirotasi sejak penerbitan                                                                   |
| `credentialHash` | `vcHash` ≠ `credentialHash` on-chain (VC diubah)                                                                      |
| `notRevoked`     | ijazah dicabut                                                                                                        |
| `graduation`     | prodi, semester, `sourceRoot`, `subject` di VC tidak sama dengan catatan mint                                         |
| `gpa`            | record YUDISIUM di paket tidak terbukti di `sourceRoot`, atau skornya ≠ `gpa` VC                                      |
| `sources`        | root sumber tidak ada di riwayat kampus **dan** riwayat PDDikti                                                       |
| `sourcesCurrent` | _warn_: laporan sumber sudah direvisi setelah ijazah terbit                                                           |
| `disclosures`    | ada MK yang digest-nya tidak ditandatangani, milik mahasiswa lain, atau proof-nya tidak sampai ke root                |
| `holder`         | pemilik token ≠ `credentialSubject.id`                                                                                |
| `anchored`       | (bila diberikan) storage SBT di blok yang di-anchor berbeda dari jawaban RPC; _warn_ bila token belum tercakup anchor |

## Bukti dari blok yang di-anchor (semua jenis)

Setiap fungsi keputusan menerima, selain pembacaan langsung dari RPC konsorsium, `anchored` (catatan yang sama dibuktikan `@elise/stateproof` di blok yang di-anchor) dan opsional `sealed` (di blok terbaru yang ditandatangani validator QBFT yang dipatok): `verifyDiplomaPackage`, `verifyCardPackage`, `verifyGradePackage` (`proveReport`), `verifyKwitansi` (`proveLedger` / `proveDisbursement`), `assessDocument(records, locale, {anchored, sealed})` (`proveDocuments`). Aturannya sama (`src/proof.ts`):

- catatan di blok itu sama dengan jawaban RPC, atau lebih lama tetapi konsisten dan memberi hasil yang sama → pemeriksaan `anchored` _ok_, hasil final;
- catatan ditulis setelah anchor terakhir (slot kosong, riwayat lebih pendek, status mundur) atau bukti tidak tersedia → `anchored` _warn_, hasil yang lolos menjadi `provisional: true` ("Terverifikasi — menunggu anchor");
- bertentangan (field tulis-sekali berbeda, pencabutan/catatan/riwayat yang sudah ter-anchor hilang, status mundur) → `anchored` _fail_, outcome `invalid` (nilai, kwitansi, berkas) atau seperti sebelumnya untuk ijazah/KTM;
- `sealed`: pemeriksaan tambahan `sealed` _ok_ ("Sealed by 3 of 4 consortium validators … awaiting the public anchor") bila catatan berlaku di blok yang ditandatangani kuorum; hasil tetap `provisional`. Di blok yang di-anchor, segel yang kurang dari kuorum menjadi _warn_ `sealed`.

Setiap hasil juga membawa `trail` (`ProofTrail`: blok yang di-anchor dan blok tersegel, dengan pemeriksaan segelnya) untuk daftar "How this was checked" di verifier dan `proof` di verify-api.

## Bukti satu nilai

Paket `{t: 'nilai', v: 1, programId, semesterId, record, proof, title?}` sebagai base64url di fragment `…/nilai/#…`. `gradePackageFromProof(res, title?)` membuatnya dari respons `GET /proof` campus-adapter (`{programId, semesterId, fields, proof}`). `record` hanya memuat nimHash ber-salt, bukan nama atau NIM; `title` hanya label dari pemegang dan bukan bagian dari bukti.

`verifyGradePackage(pkg, reads)` menghitung ulang leaf dari record, lalu:

| Hasil (`outcome`) | Artinya                                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `valid`           | proof sampai ke `alignedRoot` sekarang dan `verifyRecord` di kontrak setuju                                                            |
| `revised`         | proof sampai ke root yang pernah dikirim kampus **dan** diperiksa PDDikti, tetapi semester itu sudah disepakati ulang dengan root lain |
| `reported`        | hanya sampai ke root kampus yang tidak pernah disepakati PDDikti                                                                       |
| `unknown`         | tidak sampai ke root mana pun (nilai diubah, atau prodi/semester salah)                                                                |

Pemeriksaan: `agreed`, `current`, `contract`, `semester` (_warn_ bila data berbeda atau menunggu pemeriksaan).

## Dokumen

`sha256Hex(bytes)` memakai WebCrypto (browser dalam konteks aman, Node). `assessDocument(records)` mengurutkan catatan dari yang paling awal dan memberi `outcome` `valid` (minimal satu catatan belum dicabut), `revoked`, atau `notFound`, serta `multipleClaims` bila lebih dari satu prodi mencatat hash yang sama.

```sh
pnpm --filter @elise/credentials test
```

## Kwitansi

Tautan `<verifier>/kwitansi/#<base64url(JSON)>`. Chain hanya menyimpan hash ber-salt, jadi paket membawa tepat field dan salt yang dibutuhkan untuk menghitung ulang hash itu, dan tetap di fragmen URL:

| `kind`       | Isi paket                                                                                                 | Yang dihitung ulang                                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `pembayaran` | kode prodi, NIM, semester, pembayar, jenis biaya, jumlah, waktu, `ref` bank                               | `receiptHash` v2 → `PaymentLedger.entry`: dicatat bank (`bankAt`), dibukukan kampus (`campusAt`), jenis biaya, status refund |
| `refund`     | pembayaran di atas + jumlah, waktu, `ref` penyelesaian refund, salt jumlah                                | `refundReceipt` dan `amountCommitment(jumlah, salt)` terhadap `PaymentLedger.refund`, lalu status konfirmasi penerima        |
| `dana`       | `fundId`, nama dana, semester, NIM + salt NIM-nya, jumlah yang dijanjikan, salt jumlah, nama pemberi dana | `nimHash` → `EducationFund.disbursement`; nama dana terhadap `nameHash`; `amountCommitment` terhadap `amountHash`; status    |

Nama pemegang dan nama pemberi dana hanya cetakan, tidak tercakup hash. Hasil `verifyKwitansi`: `valid`, `unbooked` (dibayar ke bank, belum dibukukan kampus: tanda pembayaran yang disembunyikan), `pending` (menunggu konfirmasi penerima), `disputed`, atau `unknown` (ada field yang diubah, sehingga hash tidak ditemukan di chain).

## KTM digital

Kartu yang ditandatangani kampus (`StudentCardClaims`) hanya memuat bagian yang selalu terlihat dan digest per field:

| Bagian                 | Isi                                                                                                                                     |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| selalu terlihat        | `status` (`aktif`/`cuti`), `issuerName` (kampus penerbit), `issuer` (kunci kampus), `holder` (dompet), `programId`                      |
| digest (`CARD_FIELDS`) | `nama`, `nim`, `email`, `prodi`, `fakultas`, `jenjang`, `angkatan`, `foto` (SHA-256 berkas pas foto, bukan fotonya)                     |
| di chain saja          | masa berlaku, semester dasar, dicabut (hash alasan), digantikan; tidak ikut ditandatangani sehingga perpanjangan tidak butuh kartu baru |

`fieldDigest = keccak256(abi.encode(bytes16 salt, string field, string value))`; `cardHash = keccak256(canonicalJson(claims))` adalah yang dicatat `StudentCardRegistry`, dan tanda tangan kampus adalah EIP-191 atas hash itu (skema yang sama dengan VC ijazah). Tanggal lahir, NIK, dan alamat tidak punya tempat di kartu.

| Ekspor                                                                    | Isi                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cardClaims`, `cardHash`, `fieldDigest`, `recoverCardSigner`              | membuat dan menandatangani kartu (kunci tetap di pemanggil)                                                                                                                                                                                                     |
| `CardHolderPackage`, `shareCard(pkg, fields)`, `DEFAULT_REVEALED`         | paket pemegang (semua salt) dan paket yang dibagikan: field terpilih dengan salt, sisanya hanya digest; bawaan membuka semua kecuali NIM dan email                                                                                                              |
| `encodeCardPackage`, `decodeCardPackage`                                  | `{t: 'ktm', v: 1, id, n, s, g, f}` sebagai base64url di fragmen `…/ktm/#`; byte (salt, digest, tanda tangan) ditulis base64url, dan program, kunci penerbit, serta pemegang tidak ikut karena dibaca dari chain, supaya muat di QR kartu (sekitar 800 karakter) |
| `claimsOf`, `verifyCardPackage(pkg, reads)`, `photoMatches(pkg, sha256)`  | menyusun ulang kartu dari paket + catatan chain, lalu memutuskan `aktif`, `kedaluwarsa`, `dicabut`, `digantikan`, `palsu`, atau `tidak-ditemukan`                                                                                                               |
| `@elise/credentials/reads`: `readCardChain(client, {cards, anchor}, pkg)` | `StudentCardRegistry.card` + `state`, `programIssuer`, dan status semester dasar                                                                                                                                                                                |

Pemeriksaan `verifyCardPackage`: `found`, `integrity` (hash kartu yang disusun ulang = `cardHash` on-chain; field yang diubah, digest yang diganti, status atau nama kampus yang diubah semuanya gagal di sini), `issuer` (tanda tangan = kunci yang mencatat kartu), `issuerCurrent` (_warn_ bila kunci prodi sudah dirotasi atau prodi dibekukan), `state`, `enrolment` (_warn_ bila laporan semester dasar sedang Data berbeda), `holder`, dan `anchored` bila `reads.anchored` diisi (`proveCard` dari `@elise/stateproof`): _ok_ bila catatan kartu di blok yang di-anchor sama dengan jawaban RPC; _warn_ bila kartu terbit setelah anchor terakhir (slot masih kosong), bila perpanjangan atau pencabutan terbaru belum ter-anchor, atau bila bukti tidak tersedia; _fail_ bila `cardHash`/prodi/pemegang/penerbit di blok yang di-anchor berbeda (hasilnya `palsu`) atau RPC menyembunyikan pencabutan/penggantian yang sudah ter-anchor (statusnya mengikuti blok yang di-anchor).
