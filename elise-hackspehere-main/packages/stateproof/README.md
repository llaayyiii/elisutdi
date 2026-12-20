# packages/stateproof

Membaca storage kontrak konsorsium **tanpa memercayai RPC konsorsium**. Masukan tepercaya hanya dua: hash blok yang dicatat `AnchorRegistry` di chain publik, dan daftar validator QBFT yang dipatok di konfigurasi verifier sendiri. **Browser-safe** (hanya `fetch`, tanpa kunci).

1. `AnchorRegistry.latest()` di chain publik → nomor + hash blok konsorsium yang di-anchor.
2. Header blok itu diambil dari konsorsium lalu di-hash ulang secara lokal (`keccak256(RLP(header))`, termasuk field fork sampai `requestsHash`; untuk Besu QBFT dengan daftar commit seal di `extraData` dikosongkan, lihat `infra/besu/README.md`); harus sama dengan hash yang di-anchor, sehingga `stateRoot` terkunci.
3. `eth_getProof`: account proof ditelusuri dari `stateRoot` (Merkle-Patricia trie) ke `storageRoot` kontrak, lalu setiap storage proof ke nilai slot. Field `value`/`storageHash` yang dilaporkan RPC diabaikan.
4. Commit seal QBFT blok itu diperiksa terhadap validator yang dipatok (lihat di bawah); hasilnya ikut di `seal`.

State yang ditulis setelah anchor terakhir belum bisa dibuktikan terhadap anchor (terbaca nol). Dengan daftar validator yang dipatok, state itu bisa dibuktikan di **blok terbaru yang ditandatangani ⌈2n/3⌉ validator** (`at: 'sealed'`): bukti tambahan, tetapi belum final.

## Segel QBFT

`extraData` QBFT = `RLP([vanity, validator, vote, round, commitSeals])`. Setiap commit seal adalah tanda tangan secp256k1 validator (65 byte `r ‖ s ‖ v`, `v` 0/1) atas **hash blok QBFT**: `keccak256(RLP(header))` dengan daftar seal dikosongkan dan vanity, validator, vote, serta round tetap (Besu `BftBlockHashing.calculateDataHashForCommittedSeal`, `QbftExtraDataCodec` `EXCLUDE_COMMIT_SEALS`), yaitu `qbftHeaderHash`. `verifyQbftSeals(header, pinned)` memulihkan alamat penanda tangan setiap seal dan menghitung penanda tangan **berbeda** yang ada di daftar yang dipatok:

| `state`         | Arti                                                                                   |
| --------------- | -------------------------------------------------------------------------------------- |
| `sealed`        | ≥ ⌈2n/3⌉ validator yang dipatok menandatangani blok ini (3 dari 4)                     |
| `insufficient`  | header QBFT, tetapi penanda tangan dari daftar kurang dari kuorum                      |
| `notApplicable` | header tanpa `extraData` QBFT: chain pengembangan (anvil); tidak pernah dianggap gagal |
| `unpinned`      | header QBFT, tetapi verifier tidak punya daftar validator                              |

Daftar validator **tidak pernah** diambil dari header atau RPC; validator di `extraData` hanya ikut di-hash. Diuji terhadap blok Besu sungguhan (`test/fixture-besu.json`): ketiga seal memulihkan Kemdikti, LLDIKTI, dan PTS dari `docs/deployments/consortium/validators.json`; seal ganda dihitung sekali, mengubah `stateRoot` atau round membuat seal memulihkan alamat lain.

## Bukti per jenis

Slot dihitung dari tata letak Solidity di `src/layout.ts` (`STORAGE_LAYOUT`): slot dasar tiap variabel dan `[slot, offset, byte]` tiap field struct. `test/layout.test.ts` membandingkannya dengan `test/storage-layout.json` dan, bila Foundry terpasang, dengan `forge inspect <Kontrak> storageLayout` saat itu juga, sehingga perubahan tata letak kontrak langsung menggagalkan tes.

| Jenis bukti   | Fungsi                                                      | Kontrak.variabel (slot)                                                                                    | Yang dibuktikan                                                                                                                                                                                        |
| ------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ijazah        | `proveCredential({…, sbt, tokenId})`                        | `DiplomaSBT._owners` (2), `credentials` (8)                                                                | pemegang, `credentialHash`, prodi, root sumber, `subject`, `issuer`/`semesterId`/`revoked`                                                                                                             |
| KTM           | `proveCard({…, cards, cardId})`                             | `StudentCardRegistry.cards` (3)                                                                            | 8 slot kartu: hash, pemegang, penerbit, masa berlaku, pencabutan, penggantian                                                                                                                          |
| Nilai         | `proveReport({…, anchor, programId, semesterId})`           | `AcademicAnchor.issuerEntries` (4), `authorityEntries` (5), `rounds` (7), `alignedRoot` (8)                | dua putaran: panjang kedua riwayat + word ronde (flag reveal) + `alignedRoot`, lalu `root` dan `count`/`timestamp` tiap entri (≤ 32 per sisi); `status` dihitung ulang seperti `AcademicAnchor.status` |
| Kwitansi      | `proveLedger({…, payments, programId, receipt})`            | `PaymentLedger.entries` (3), `refunds` (5), kunci `keccak256(abi.encode(programId, receipt))`              | entri (prodi, jenis biaya, `bankAt`, `campusAt`) dan refund (status, penerima, receipt refund, komitmen jumlah, waktu)                                                                                 |
| Kwitansi dana | `proveDisbursement({…, fund, fundId, semesterId, nimHash})` | `EducationFund.disbursements` (4), kunci `keccak256(abi.encode(fundId, semesterId, nimHash))`; `funds` (3) | 7 slot pencairan dan `nameHash` dana                                                                                                                                                                   |
| Berkas        | `proveDocuments({…, documents, sha256})`                    | `DocumentRegistry.claimants` (1), `documents` (0), kunci `keccak256(abi.encode(programId, sha256))`        | dua/tiga putaran: panjang `claimants[sha256]`, programId tiap pengklaim (≤ 16), lalu setiap catatan (jenis, pencatat, waktu, ref, dicabut, alasan)                                                     |

Semua fungsi `prove*` mengembalikan `{state: 'proven', basis, blockNumber, blockHash, timestamp, seal, …hasil dekode}` atau `{state: 'unavailable', reason, seal?}` dan tidak pernah melempar. Opsi bersama (`ProofOptions`): `consortiumRpc`, `publicRpc`, `anchorRegistry`, `validators` (daftar yang dipatok), `at` (`'anchored'`, bawaan, atau `'sealed'`). Keputusan (cocok, lebih lama tetapi konsisten, atau bertentangan dengan jawaban RPC) dibuat `@elise/credentials`.

## Ekspor lain

| Ekspor                                                                                                                                                                                                                                                   | Isi                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proveAt(opts, read)`                                                                                                                                                                                                                                    | blok tepercaya sekali, lalu `read(get)` boleh membaca beberapa putaran; semua dibuktikan di blok yang sama                                                                                           |
| `proveAnchoredStorage({…, contract, slots})`                                                                                                                                                                                                             | `{ok, basis, blockNumber, blockHash, timestamp, seal, values}` atau `{ok: false, reason}`                                                                                                            |
| `verifyQbftSeals`, `parseQbftExtraData`, `qbftQuorum`                                                                                                                                                                                                    | pemeriksaan seal (di atas)                                                                                                                                                                           |
| `headerHash`, `headerFields`, `qbftHeaderHash`, `headerHashes`                                                                                                                                                                                           | hash header dari field RPC, aturan Ethereum dan QBFT                                                                                                                                                 |
| `verifyMptProof`, `verifyAccount`, `verifyStorage`, `verifyProofResponse`                                                                                                                                                                                | verifikasi proof (termasuk exclusion proof)                                                                                                                                                          |
| `credentialSlots`/`decodeCredential`, `cardSlots`/`decodeCard`, `reportSlots`/`reportEntrySlots`/`reportStatus`, `ledgerSlots`/`decodeLedger`, `disbursementSlots`/`fundNameSlot`/`decodeDisbursement`, `claimantsSlot`/`documentSlots`/`decodeDocument` | aritmetika slot dan dekode per kontrak; `infra/deploy/public-rpc-policy.mjs` memakai fungsi yang sama untuk menentukan slot `PaymentLedger`/`EducationFund` yang boleh dibuktikan lewat proxy publik |
| `STORAGE_LAYOUT`                                                                                                                                                                                                                                         | tata letak yang dipatok                                                                                                                                                                              |

## Tes

Tes berjalan tanpa chain:

- `test/stateproof.test.ts`: `test/fixture.json` (anvil) berisi header, proof AnchorRegistry (slot terisi dan kosong), exclusion proof akun yang tidak ada, slot kredensial, dan slot kartu KTM; `proveAnchoredStorage` lewat JSON-RPC tiruan (termasuk RPC yang berbohong).
- `test/besu.test.ts`: blok Besu QBFT sungguhan (`test/fixture-besu.json`): aturan hash QBFT, `eth_getProof` Besu, pemulihan seal (3 dari 4), seal ganda/kurang/asing, `at: 'sealed'`.
- `test/records.test.ts`: `test/fixture-records.json`: storage laporan nilai, pembayaran + refund, pencairan dana, dan dua catatan berkas yang ditulis dengan `anvil_setStorageAt` di slot `layout.ts`, lalu jawaban JSON-RPC anvil diputar ulang; bukti palsu dan nilai `value` palsu dari RPC ditolak.
- `test/layout.test.ts`: tata letak yang dipatok.

e2e (`tests/e2e/test/diploma.test.ts`, `portal-documents.test.ts`, `portal-payments.test.ts`) membuktikan ijazah, KTM, nilai, berkas, dan kwitansi sungguhan di anvil dengan fungsi ini: "menunggu anchor" sebelum blok di-anchor, hijau sesudahnya.

```sh
pnpm --filter @elise/stateproof test
pnpm --filter @elise/stateproof fixture            # tulis ulang test/fixture.json dari anvil sementara (butuh Foundry + forge build)
pnpm --filter @elise/stateproof fixture:records    # tulis ulang test/fixture-records.json dari anvil sementara
pnpm --filter @elise/stateproof fixture -- --besu http://127.0.0.1:4730   # test/fixture-besu.json dari jaringan Besu yang berjalan
UPDATE_LAYOUT=1 node --test packages/stateproof/test/layout.test.ts        # setelah perubahan tata letak yang disengaja
```
