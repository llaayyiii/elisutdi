# contracts

Proyek Foundry mandiri (tanpa `node_modules`). Dependensi dikunci lewat Soldeer: OpenZeppelin 5.6.1, forge-std 1.9.6 (`soldeer.lock`).

```sh
forge soldeer install      # unduh dependensi ke dependencies/
forge test                 # 218 tes
forge coverage --report summary
forge lint src script
```

## Kontrak

| Kontrak               | Peran                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GovernanceCouncil`   | Admin semua kontrak setelah deploy. Konfigurasi bawaan: satu superadmin pemerintah (Kemdikti), `requiredGov` 1, `requiredCampus` 0; tetap bisa dewan multipihak (mis. ≥2 pemerintah + ≥1 kampus). Setiap usulan publik dengan `descriptionHash`, lalu timelock (maks 90 hari). Ambang pemerintah minimal 1; ambang kampus boleh 0 dan tidak boleh melebihi jumlah anggota kampus.         |
| `AcademicAnchor`      | Dual attestation kampus ↔ PDDikti dengan commit-reveal: kedua pihak mengirim segel dulu (`commitRoot`, `attestRoot`), root baru dibuka (`reveal`) setelah kedua segel masuk. Prodi didaftarkan sekali, kunci dirotasi lewat dewan, pause guardian berakhir sendiri. `roundProgress` menunjukkan ronde yang lewat tenggat (`roundDeadline`, bawaan 30 hari) dan pihak yang belum bergerak. |
| `DiplomaSBT`          | Ijazah ERC-5192; mint wajib membawa Merkle proof record YUDISIUM dari laporan terverifikasi.                                                                                                                                                                                                                                                                                              |
| `EthereumDIDRegistry` | Subset ERC-1056 dengan tanda tangan EIP-712 (terikat chainId dan alamat kontrak).                                                                                                                                                                                                                                                                                                         |
| `PaymentLedger`       | Log pembayaran bank ↔ kampus, dikunci per (prodi, struk), dengan jenis biaya (UKT, SPI/IPI, WISUDA, KKN, DENDA, LAINNYA) yang wajib sama di kedua sisi. Refund dari bank dikonfirmasi mahasiswa lewat tanda tangan EIP-712: jumlah sama → `REFUND_CONFIRMED`, berbeda → `REFUND_DISPUTED`.                                                                                                |
| `FeeSchedule`         | Tarif resmi per (prodi, tahun akademik, jenis biaya, golongan), diterbitkan kunci kampus prodi. Setiap perubahan menambah versi baru dengan hash alasan; riwayat tidak pernah ditimpa.                                                                                                                                                                                                    |
| `DocumentRegistry`    | Notarisasi hash file, dikunci per (prodi, hash); `recordsOf(hash)` menampilkan semua klaim.                                                                                                                                                                                                                                                                                               |
| `EducationFund`       | Dana pendidikan (KIP, beasiswa): otorisasi dari laporan terverifikasi, pencairan oleh bank (wajib menyebut struk yang sudah di-`settle` bank di `PaymentLedger` untuk prodi yang sama), lalu mahasiswa menandatangani jumlah yang diterima (EIP-712); jumlah berbeda → DISPUTED. Jumlah hanya disimpan sebagai komitmen hash.                                                             |
| `ObjectionRegistry`   | Keberatan mahasiswa (nilai, pembayaran, dana, lainnya) yang ditandatangani dompet mahasiswa (EIP-712) dan bisa di-relay siapa saja; kampus menjawab, kampus atau PDDikti menyelesaikan atau mengeskalasi. Setiap perubahan status tercatat dengan waktu.                                                                                                                                  |
| `StudentCardRegistry` | KTM digital: hanya hash kartu, dompet pemegang, kunci penerbit, masa berlaku, dan pencabutan (hash alasan). Terbit dan perpanjangan wajib membawa salah satu record nilai mahasiswa (bukan YUDISIUM) dengan Merkle proof terhadap laporan terverifikasi; satu kartu berlaku per subjek dan per dompet di setiap prodi, kartu baru menggantikan yang lama.                                 |
| `AnchorRegistry`      | Di chain publik: hash blok konsorsium, tidak pernah ditimpa.                                                                                                                                                                                                                                                                                                                              |

## Deploy

Dua script, satu per chain. Logika bootstrap ada di `deploy()` dan dipanggil langsung oleh `test/Deployment.t.sol`.

```sh
# konsorsium: deploy, daftarkan prodi, beri peran, serahkan admin ke dewan, deployer melepas haknya
PRIVATE_KEY=0x… COUNCIL_GOV=0x<superadmin> COUNCIL_DELAY=604800 \
GUARDIAN=0x<superadmin> AUTHORITY=0x… BANK=0x… \
PROGRAM_CODES="KSA/S1-INFORMATIKA,KSB/S1-SISTEM-INFORMASI" PROGRAM_ISSUERS=0x…,0x… \
[FUNDERS=0x…] [COUNCIL_CAMPUS=0xD,0xE COUNCIL_REQUIRED_GOV=2 COUNCIL_REQUIRED_CAMPUS=1] \
forge script script/Deploy.s.sol:DeployConsortium --rpc-url $RPC_URL --broadcast

# chain publik: dewan dengan anggota dan ambang yang sama + AnchorRegistry
PRIVATE_KEY=0x… COUNCIL_GOV=0x<superadmin> COUNCIL_DELAY=604800 ANCHORER=0x… \
forge script script/Deploy.s.sol:DeployPublic --rpc-url $PUBLIC_RPC_URL --broadcast
```

`COUNCIL_MIN_DELAY` (opsional, bawaan 604800 = 7 hari) adalah batas bawah masa tunggu dewan, `minDelay` immutable di `GovernanceCouncil`: konstruktor menolak `COUNCIL_DELAY` di bawahnya dan `setDelay` tidak pernah bisa turun di bawahnya. Hanya demo lokal yang menurunkannya ke masa tunggu demonya (`infra/local`, 120 detik). Dewan Base Sepolia yang sudah ter-deploy dibuat sebelum batas ini ada (masa tunggu 7 hari) dan tidak di-deploy ulang.

`AcademicAnchor` menolak satu alamat yang sekaligus `AUTHORITY` (PDDikti) dan kunci prodi (`RoleConflict`), dan segel PDDikti final begitu salah satu pihak sudah reveal di ronde itu (`RoundRevealing`).

Hasil alamat ditulis ke `deployments/consortium-<chainId>.json` (termasuk `fees`, `objections`, dan `cards`) dan `deployments/public-<chainId>.json`. `FeeSchedule`, `ObjectionRegistry`, dan `DocumentRegistry` tidak punya admin: semua haknya berasal dari `AcademicAnchor` (kunci kampus, peran AUTHORITY, pause), jadi dewan mengaturnya lewat anchor. `StudentCardRegistry` juga mengambil penulisnya dari anchor; admin-nya (dewan) hanya bisa mengubah `maxValidity`. Tidak ada variabel env wajib yang baru.

## Fixture paritas

`test/fixtures/*.json` dibuat oleh `packages/hashing` (`pnpm fixtures` dari root): Merkle tree dan record YUDISIUM, tanda tangan DID, segel commit-reveal, serta tanda tangan `Acknowledge`, `ConfirmRefund`, dan `FileObjection`. `ServiceParity.t.sol` menjalankan alur penuh hanya dengan nilai dari TypeScript.

## Catatan desain

- Tata kelola satu superadmin: `COUNCIL_GOV` berisi satu alamat Kemdikti, `COUNCIL_CAMPUS` dikosongkan, `COUNCIL_REQUIRED_GOV` 1 dan `COUNCIL_REQUIRED_CAMPUS` 0 (bawaan script), dan `GUARDIAN` alamat yang sama. Superadmin tetap tidak bisa memanggil fungsi admin langsung: usulan yang ia ajukan langsung masuk timelock (persetujuannya dihitung saat mengusulkan), terlihat di event `Proposed`/`Queued` bersama `descriptionHash`, dan baru bisa dijalankan setelah `delay`. Menarik persetujuan (`revokeApproval`) menghentikan timelock; menyetujui lagi memulai timelock penuh. Ambang pemerintah tidak pernah 0, jadi anggota kampus saja tidak pernah memutuskan, dan superadmin terakhir tidak bisa dikeluarkan (`BadThresholds`). `SuperadminCouncilTest` dan `Deployment.t.sol` menguji konfigurasi ini; tes dewan multipihak tetap ada.

- `DocumentRegistry` dikunci per (prodi, hash): kampus lain tidak bisa mencatat hash dokumen milik kampus lain lebih dulu untuk menghalangi pemilik sahnya. API: `document(programId, hash)`, `recordsOf(hash)`, `revoke(programId, hash, reason)`.
- Dual attestation memakai commit-reveal, sehingga PDDikti tidak bisa menyalin root kampus dari chain.
- `EducationFund` melacak dana pendidikan sampai tanda tangan mahasiswa. `settle` wajib menyebut struk yang sudah dicatat bank di `PaymentLedger` untuk prodi yang sama, dan satu struk hanya bisa dipakai satu pencairan (`ReceiptUsed`), sehingga satu transfer tidak bisa dilaporkan dua kali. Konstruktor menolak `PaymentLedger` yang membaca anchor lain.
- Jenis biaya (`FeeTypes`: `UKT`=1, `SPI_IPI`=2, `WISUDA`=3, `KKN`=4, `DENDA`=5, `LAINNYA`=6; 0 tidak sah) dipakai bersama `PaymentLedger` dan `FeeSchedule`. Penulis pertama di `PaymentLedger` menetapkan jenisnya; penulis kedua yang menyebut jenis lain ditolak (`FeeTypeMismatch`). `receiptHash` di `packages/hashing` ikut meng-hash kode jenis biaya dengan domain `ELISE/payment/v2`.
- Refund `PaymentLedger`: hanya untuk struk yang sudah di-`settle` bank, satu refund per struk, dan satu struk refund tidak bisa ditautkan ke dua pembayaran (`refundFor`). Tanda tangan `ConfirmRefund(programId, receipt, refundReceipt, receivedHash)` terikat chainId dan alamat kontrak. Tidak ada jalur ubah atau hapus.
- `FeeSchedule`: `academicYear` adalah tahun awal (2025 untuk 2025/2026), `golongan` 0 untuk biaya yang tidak bergolongan. `effectiveFrom` tidak boleh mundur, sehingga `effectiveAt(…, t)` selalu jelas; `current` = versi yang berlaku sekarang, `latest` = versi terakhir yang diterbitkan (bisa berlaku di masa depan), `history` = semua versi, `tariffs(programId)` = semua kunci tarif prodi. Menerbitkan ulang nilai yang sama ditolak (`NoChange`). Tarif Rp 0 diperbolehkan (misalnya golongan yang dibebaskan).
- Tenggat ronde (`AcademicAnchor.roundDeadline`, 1–180 hari, diubah dewan lewat `setRoundDeadline`) hanya informasi untuk pemantauan: `roundProgress` mengembalikan `overdue`, `waitingOn` (`CAMPUS`, `AUTHORITY`, `BOTH`, atau `NONE`) dan `dueAt`. Tenggat dihitung dari `commitRoot` dan dibaca saat dipanggil, jadi perubahan tenggat juga berlaku untuk ronde yang sedang terbuka. Status, segel, dan reveal tidak berubah setelah tenggat lewat.
- `ObjectionRegistry`: alur `FILED → RESPONDED → ESCALATED → RESOLVED` (eskalasi dan penyelesaian juga bisa langsung dari `FILED`). Hanya kunci kampus prodi saat ini yang menjawab; setelah dieskalasi hanya PDDikti yang bisa menyelesaikan; `RESOLVED` final. `trail(id)` menyimpan setiap langkah (status, pelaku, waktu, hash). Tanda tangan `FileObjection` memakai nonce per mahasiswa sehingga sekali pakai. Kontrak hanya memeriksa bahwa penanda tangan adalah dompet yang mengajukan; **pengaitan dompet dengan NIM untuk sementara dilakukan off-chain lewat binding DID** (`EthereumDIDRegistry`), dan `subject` adalah nimHash ber-salt yang sama dengan leaf laporan.
- Deploy dan bootstrap dewan ditulis sebagai Foundry script, dan tes bootstrap memanggil script yang sama.
- Dependensi lewat Soldeer, bukan `node_modules`.

### `StudentCardRegistry`

- `issue(programId, cardHash, holder, validUntil, semesterId, enrolment, proof, replaces)`: hanya kunci kampus prodi saat ini (mengikuti `rotateIssuer`; kunci yang dibekukan `address(0)` tidak bisa menulis), berhenti saat anchor di-pause. `enrolment` harus record nilai mahasiswa di laporan semester itu yang statusnya Terverifikasi (`verifyRecord`), bukan record YUDISIUM. `nimHash` record itu menjadi `subject` kartu. Jadi **status "aktif" dibuktikan on-chain**: kartu hanya bisa terbit untuk seseorang yang ada di laporan yang disepakati kampus dan PDDikti, dan satu record hanya bisa mendukung satu kartu berlaku.
- Masa berlaku: `validUntil` harus di masa depan dan paling lama `maxValidity` (bawaan 365 hari, 30 hari–4 tahun, diubah dewan) setelah semester dasarnya disepakati (`agreedAt`: reveal terakhir kedua pihak). Kartu tidak bisa dihidupkan bertahun-tahun dari laporan lama.
- Satu kartu berlaku (belum dicabut atau diganti) per `subject` dan per dompet `holder` di setiap prodi. Kartu baru untuk subjek atau dompet yang sama menandai kartu lama `replacedBy`; `replaces` menyebut kartu lain yang diganti bila subjek dan dompet sama-sama berubah (semester baru dan dompet baru).
- `renew(id, validUntil, semesterId, enrolment, proof)`: kartu yang masih berlaku (termasuk yang kedaluwarsa) diperpanjang dengan laporan semester yang sama atau lebih baru; `subject` mengikuti record baru, `cardHash` tetap, jadi QR yang sudah dicetak tetap berlaku.
- `revoke(id, reasonHash)`: alasan wajib; kartu tetap tercatat. `state(id)`: `NONE`, `ACTIVE`, `EXPIRED`, `REVOKED`, `REPLACED` (dicabut mengalahkan diganti, diganti mengalahkan kedaluwarsa).
- Isi kartu (nama, NIM, email, prodi, fakultas, jenjang, angkatan, hash foto) tidak pernah ke chain; hanya `cardHash` dari `packages/credentials`. Hash kartu tidak dihitung di Solidity, jadi tidak perlu fixture paritas; record dan proof memakai `leafOf` yang sudah diuji di `MerkleParity.t.sol`.
