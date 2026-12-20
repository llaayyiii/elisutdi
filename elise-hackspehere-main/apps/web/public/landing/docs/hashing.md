# packages/hashing

Encoding yang **wajib identik** di kampus, PDDikti, KIP, verifier, dan kontrak.

| Ekspor                                           | Isi                                                                                                                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `canonical`, `leafHash`, `buildTree`, `proofFor` | Leaf nilai kanonik dan Merkle tree (StandardMerkleTree, leaf di-hash dua kali)                                                                                                       |
| `graduationRecord`, `isGraduation`               | Record YUDISIUM yang dibuktikan `DiplomaSBT.mint`                                                                                                                                    |
| `@elise/hashing/contexts`                        | Alamat terpisah per konteks (`contextPrivateKey`, `WALLET_CONTEXTS`), salt per konteks (`contextSalt`), record `@KTM`/`@DANA` (`contextRecord`, `isContextRecord`, `isCourseRecord`) |
| `receiptHash`, `FEE_TYPE`, `feeTypeCode`         | Struk pembayaran ber-salt (`PaymentLedger`), domain `ELISE/payment/v2`, termasuk kode jenis biaya (sama dengan `FeeTypes.sol`)                                                       |
| `sealOf`                                         | Segel commit-reveal, sama dengan `AcademicAnchor.sealOf`                                                                                                                             |
| `amountCommitment`                               | Komitmen jumlah (`EducationFund`, refund `PaymentLedger`)                                                                                                                            |
| `objectionStatementHash`, `objectionText`        | Hash pernyataan keberatan (`ObjectionRegistry.evidenceHash`): MK, teks (NFC, trim), SHA-256 dokumen pendukung, salt acak; teks tidak pernah ke chain                                 |
| `nikCommitment`, `NIK_ATTRIBUTE`, `normalizeNik` | Komitmen NIK ber-salt untuk atribut DID `elise/nikHash` (`EthereumDIDRegistry`), domain `ELISE/nik/v1`                                                                               |
| `@elise/hashing/typed-data`                      | Definisi EIP-712: `SetAttribute` dan `RevokeAttribute` (DID), `Acknowledge` (dana pendidikan), `ConfirmRefund` (refund), `FileObjection` (keberatan, plus `OBJECTION_KIND`)          |

```sh
pnpm --filter @elise/hashing test   # unit + kesegaran fixture
pnpm fixtures                       # tulis ulang contracts/test/fixtures/*.json
```

Fixture `merkle`, `did`, `seal`, `fund-ack`, `refund`, `objection` dibaca tes Foundry (`MerkleParity`, `EthereumDIDRegistry`, `ServiceParity`). Kalau encoding berubah di salah satu sisi, tes di sisi lain gagal.
