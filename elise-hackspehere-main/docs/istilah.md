# Istilah

Satu daftar kata untuk semua yang dibaca orang di portal (`apps/web`), verifikasi publik (`apps/verifier`), dan keluaran `pnpm demo`. Sumber kebenarannya ada di kode: `packages/credentials/src/labels.ts` (diimpor sebagai `@elise/credentials/labels`). Tabel di bawah adalah salinannya untuk pembaca; bila berbeda, kode yang benar.

Portal tampil dalam bahasa Inggris secara bawaan; kolom "Label Inggris" adalah kata yang tampil di UI berbahasa Inggris (`termLabel(term, locale)`, lihat `docs/i18n.md`). Nama enum kontrak dan data di chain tidak diganti. Kodenya hanya muncul di bagian **Detail teknis** / **Rincian teknis**, di tooltip, dan di atribut `data-*` yang dipakai tes.

## Status laporan semester

`AcademicAnchor.Status`, per prodi × semester. Di TypeScript namanya `MENUNGGU` / `SELARAS` / `SELISIH` (`STATUS` di `@elise/chain`); kata itu tidak lagi tampil di UI.

| Label di UI          | Label Inggris (dokumen) | Kode kontrak  | Arti                                                                                      |
| -------------------- | ----------------------- | ------------- | ----------------------------------------------------------------------------------------- |
| Menunggu pemeriksaan | Awaiting review         | `PENDING`     | Kampus sudah melapor; PDDikti belum menghitung ulang laporannya, atau ronde masih terbuka |
| Terverifikasi        | Verified                | `ALIGNED`     | Sidik jari laporan kampus dan hasil hitungan PDDikti dari Neo Feeder sama                 |
| Data berbeda         | Data differs            | `DISCREPANCY` | Sidik jari kampus dan PDDikti berbeda: data yang dikirim ke PDDikti tidak sama            |

## Dana beasiswa dan refund

`EducationFund.State` (pencairan beasiswa) dan `PaymentLedger.RefundState` (refund). Kata konfirmasi penerima sama untuk keduanya.

| Label di UI                       | Label Inggris (dokumen)                 | Kode kontrak                       | Arti                                                                           |
| --------------------------------- | --------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------ |
| Belum disetujui                   | Not approved                            | `NONE`                             | Belum ada otorisasi                                                            |
| Disetujui                         | Approved                                | `AUTHORIZED`                       | Lolos cek data dan disetujui pemberi dana                                      |
| Dibayar bank, menunggu konfirmasi | Paid by the bank, awaiting confirmation | `SETTLED`                          | Bank sudah membayar; penerima belum menandatangani jumlahnya                   |
| Menunggu konfirmasi               | Awaiting confirmation                   | `REFUND_RECORDED`                  | Bank mengembalikan uangnya; penerima belum menandatangani                      |
| Diterima utuh                     | Received in full                        | `ACKNOWLEDGED`, `REFUND_CONFIRMED` | Penerima menandatangani jumlah yang sama dengan yang dijanjikan / dicatat bank |
| Diterima kurang                   | Received short                          | `DISPUTED`, `REFUND_DISPUTED`      | Penerima menandatangani jumlah yang berbeda                                    |
| Dibatalkan                        | Cancelled                               | `CANCELLED`                        | Persetujuan dibatalkan sebelum dibayar                                         |
| Lewat tenggat                     | Overdue                                 | (dihitung layanan)                 | Penerima belum mengonfirmasi dan tenggatnya lewat                              |

Di lencana refund kata ini didahului "Refund" (mis. "Refund diterima utuh").

## Pengajuan beasiswa

Status pengajuan mahasiswa di layanan pemberi dana (`kip-service`, `APPLICATION_STATUS` di `labels.ts`). Setelah disetujui, statusnya di jaringan ELISE mengikuti tabel dana beasiswa di atas.

| Label di UI         | Label Inggris (dokumen) | Kode                  | Arti                                                                                                        |
| ------------------- | ----------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| Diajukan            | Submitted               | `DIAJUKAN`            | Mahasiswa mengajukan; kampus belum memverifikasi                                                            |
| Diverifikasi kampus | Verified by the campus  | `DIVERIFIKASI_KAMPUS` | Kampus memastikan mahasiswa aktif dan ada di laporan terverifikasi terbaru; menunggu keputusan pemberi dana |
| Disetujui           | Approved                | `DISETUJUI`           | Pemberi dana menyetujui; tercatat Disetujui (`AUTHORIZED`) di jaringan ELISE dan masuk batch pencairan      |
| Ditolak             | Rejected                | `DITOLAK`             | Ditolak kampus atau pemberi dana, dengan alasan tertulis                                                    |

## Pembayaran (buku kampus dan audit)

| Label di UI              | Label Inggris (dokumen)     | Kode                          | Arti                                                                 |
| ------------------------ | --------------------------- | ----------------------------- | -------------------------------------------------------------------- |
| Tercatat bank dan kampus | Recorded by bank and campus | `bankAt > 0`, `campusAt > 0`  | Bank mencatat dan kampus membukukan                                  |
| Tidak dibukukan kampus   | Not booked by the campus    | `bankAt > 0`, `campusAt = 0`  | Bank menerima uangnya, kampus tidak mencatatnya                      |
| Tanpa konfirmasi bank    | No bank confirmation        | `bankAt = 0`, `campusAt > 0`  | Kampus membukukan pembayaran yang tidak dicatat bank                 |
| Bayar ganda              | Double charge               | tanda `BAYAR_GANDA` dari bank | Biaya yang sama dibayar lebih dari sekali, sudah atau belum direfund |

Temuan audit (`apps/web/lib/payment-findings.ts`) memakai satu definisi untuk kartu, chip filter, dan baris; satu struk bisa punya beberapa temuan.

## KTM digital

`StudentCardRegistry.State`: **Aktif** (`ACTIVE`), **Kedaluwarsa** (`EXPIRED`), **Dicabut** (`REVOKED`), **Digantikan** (`REPLACED`). Status akademik pada kartu yang tidak aktif tidak pernah ditulis "Mahasiswa aktif".

## Hasil verifikasi publik

Judul hasil di verifier publik (`apps/verifier`) dan `status`/`provisional`/`assurance` di API verifikasi (`services/verify-api`); katanya ada di `VERIFICATION_BASIS` (`labels.ts`). Semua jenis bukti (ijazah, KTM, nilai, kwitansi, berkas) dibuktikan di blok yang di-anchor ke jaringan publik. Untuk tanda tangan validator QBFT di teks utama pakai "ditandatangani validator konsorsium", bukan "segel" (kata itu untuk laporan yang dikunci).

| Label di UI                                                                                  | Label Inggris (dokumen)                                                       | Kode                                      | Arti                                                                                                                                                       |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Asli dan berlaku / asli dan aktif / sesuai laporan yang terverifikasi / tercatat dan berlaku | Genuine and valid / active / matches the verified report / recorded and valid | `valid`, `aktif` + `assurance: anchored`  | Lolos semua pemeriksaan dan catatannya terbukti di blok yang di-anchor ke jaringan publik (warna hijau)                                                    |
| Terverifikasi — menunggu anchor                                                              | Verified — awaiting anchor                                                    | `provisional: true`, `MENUNGGU_ANCHOR`    | Lolos menurut jaringan ELISE, tetapi belum terbukti di jaringan publik: bukti belum tersedia atau catatan ditulis setelah anchor terakhir (warna kuning)   |
| Ditandatangani 3 dari 4 validator konsorsium, menunggu anchor                                | Sealed by 3 of 4 consortium validators, awaiting public anchor                | `assurance: sealed` (tetap `provisional`) | Catatan yang lebih baru dari anchor terakhir terbukti di blok yang ditandatangani ≥ 2/3 validator yang dipatok; baris bukti tambahan di bawah judul kuning |
| Jangan percayai hasil ini                                                                    | Do not trust this result                                                      | `invalid`, `TIDAK_SAH`                    | Blok yang di-anchor bertentangan dengan jawaban server jaringan ELISE (warna merah)                                                                        |
| Pemeriksaan tanda tangan validator tidak berlaku (chain pengembangan)                        | Seal check not applicable (development chain)                                 | `seal.state: notApplicable`               | Chain lokal (anvil) tanpa segel QBFT; bukan kegagalan                                                                                                      |

## Bukti pemegang

Verifier publik (**Konfirmasi pemegang**), portal (**Buktikan Anda pemegangnya**), `holder` di API verifikasi, dan kolom Pemegang di Riwayat akses data. Kodenya `HolderReason` di `packages/credentials/src/holder.ts`. "Permintaan" = kode `ELISE-HC1.…` dari pemeriksa, "jawaban" = kode `ELISE-HR1.…` dari mahasiswa; jangan pakai "challenge", "nonce", atau "signature" di teks utama.

| Label di UI                                | Label Inggris (dokumen)              | Kode                                    | Arti                                                                                                     |
| ------------------------------------------ | ------------------------------------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Pemegang dikonfirmasi                      | Holder confirmed                     | `confirmed`, `holderConfirmed: true`    | Jawaban ditandatangani kunci alamat pemegang yang terbukti di chain, untuk permintaan yang masih berlaku |
| Pemegang belum dikonfirmasi (hanya tautan) | Holder not confirmed (link only)     | `notRequested`, `holderConfirmed: null` | Diperiksa dengan tautan saja; tidak ada yang diminta membuktikan pemegangnya (warna netral)              |
| Pemegang tidak dikonfirmasi                | Holder not confirmed                 | `wrongSigner`, `expired`, `replayed`, … | Ada jawaban, tetapi tidak lolos; alasannya ditulis dengan kata biasa                                     |
| Bukti nilai tidak terikat ke pemegang      | Grade proofs aren't tied to a holder | `notApplicable`                         | Bukti nilai tidak memuat alamat pemegang; siapa pun yang punya tautannya bisa menunjukkannya             |

## Impor nilai, pas foto, dan akun staf

Label portal saja (tidak ada di chain); kodenya di `apps/web/lib/photos.ts`, `apps/web/app/(portal)/kampus/nilai/import-form.tsx`, dan `apps/web/app/(portal)/kampus/pengguna/page.tsx`.

| Label di UI          | Label Inggris (dokumen) | Kode           | Arti                                                                                       |
| -------------------- | ----------------------- | -------------- | ------------------------------------------------------------------------------------------ |
| Baru                 | New                     | `baru`         | Baris impor menambah nilai yang belum ada di SIAKAD                                        |
| Berubah              | Changed                 | `ubah`         | Baris impor mengubah skor yang ada (versi naik; di semester yang sudah dilaporkan: revisi) |
| Sama                 | Unchanged               | `sama`         | Baris impor sama persis dengan SIAKAD; tidak mengubah apa pun                              |
| Ditolak              | Rejected                | `errors`       | Baris impor tidak sah; alasannya tampil di barisnya dan tidak ada yang disimpan            |
| Menunggu persetujuan | Awaiting approval       | `pending`      | Pas foto diunggah mahasiswa; prodi belum memutuskan                                        |
| Disetujui            | Approved                | `approved`     | Pas foto dipakai KTM berikutnya                                                            |
| Ditolak              | Rejected                | `rejected`     | Pas foto ditolak prodi; alasannya terlihat mahasiswa                                       |
| Diganti foto lain    | Replaced                | `superseded`   | Ada foto yang lebih baru                                                                   |
| Aktif                | Active                  | `active = 1`   | Akun staf bisa masuk                                                                       |
| Menunggu atur sandi  | Awaiting password       | tautan terbuka | Akun dibuat atau sandinya diatur ulang; tautan sekali pakai belum dipakai                  |
| Nonaktif             | Deactivated             | `active = 0`   | Akun tidak bisa masuk; semua sesinya berakhir                                              |

## Riwayat akses data

Label portal saja; kodenya di `apps/web/lib/access-log.ts` dan `services/verify-api/src/access.ts`.

| Label di UI                | Label Inggris (dokumen) | Kode               | Arti                                                                                               |
| -------------------------- | ----------------------- | ------------------ | -------------------------------------------------------------------------------------------------- |
| Riwayat akses data         | Who checked my data     | `/mahasiswa/akses` | Pemeriksaan ijazah atau KTM mahasiswa oleh pemberi kerja lewat API verifikasi                      |
| Tujuan tidak disebutkan    | Purpose not stated      | `purpose` kosong   | Pemberi kerja tidak mengisi `purpose` saat memeriksa                                               |
| Data yang ditampilkan      | Details shown           | `disclosed`        | Nama data yang dibuka tautan yang diperiksa (nama, IPK, nilai mata kuliah, …), tidak pernah isinya |
| Ditandai                   | Flagged                 | `flag_reason`      | Mahasiswa tidak mengenali pemeriksaan itu; terlihat superadmin di samping kunci pemberi kerja      |
| Saya tidak melamar ke sana | I did not apply there   | `not-applied`      | Alasan tanda                                                                                       |
| Tujuannya tidak sesuai     | Purpose doesn't match   | `purpose-mismatch` | Alasan tanda                                                                                       |
| Lainnya                    | Other                   | `other`            | Alasan tanda, dengan catatan opsional                                                              |

## Aturan bahasa

Teks utama memakai bahasa Indonesia sehari-hari. Istilah teknis hanya di **Detail teknis** / **Rincian teknis**, dan di sana tetap akurat.

| Hindari di teks utama                          | Pakai                                                            |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| segel, menyegel root, commit                   | laporan dikunci                                                  |
| reveal, buka segel                             | dibuka untuk diperiksa                                           |
| ronde terbuka                                  | menunggu pemeriksaan PDDikti                                     |
| root Merkle, hash, sidik jari ber-salt, digest | sidik jari laporan / data (nilai mentah hanya di detail teknis)  |
| attest, attestation                            | pemeriksaan PDDikti                                              |
| SBT                                            | ijazah digital                                                   |
| DID                                            | identitas digital                                                |
| wallet, dompet                                 | dompet digital                                                   |
| alamat per konteks, pairwise wallet            | alamat terpisah (alamatnya hanya di detail teknis)               |
| on-chain, di chain, kontrak `X`                | tercatat di jaringan ELISE (nama kontrak hanya di detail teknis) |
| notarisasi                                     | dicatat di jaringan                                              |
| timelock                                       | masa tunggu                                                      |
| guardian pause                                 | jeda darurat                                                     |
| otorisasi                                      | setujui / disetujui                                              |
| SELARAS / SELISIH / MENUNGGU                   | Terverifikasi / Data berbeda / Menunggu pemeriksaan              |

Tombol dan keadaan kosong memakai kata kerja yang dimengerti orang awam: "Kirim laporan", "Periksa sekarang", "Bagikan ijazah", "Konfirmasi dana diterima".
