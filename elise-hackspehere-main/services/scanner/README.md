# services/scanner

**Dijalankan oleh:** Pemerintah (Kemdikti/LLDIKTI) · **Kunci yang dipegang:** tidak ada

Pintu masuk pemindaian keamanan web2: pengelola memasukkan tautan situs/aplikasi
yang **mereka miliki**, membuktikan kepemilikan (DNS TXT atau berkas
`/.well-known`), lalu mesin pemindai ELISE memindai celah keamanan dan mengembalikan
laporan beserta langkah perbaikan.

Service ini **tidak memindai sendiri**. Ia hanya pintu depan ber-otorisasi di
depan mesin pemindai ELISE (`SCAN_ENGINE_URL`): meneruskan init/cek verifikasi, memulai scan,
mendaftar scan, dan mengambil laporan. Semua pekerjaan berat (planner/worker,
guard yang memblokir aksi merusak, laporan + remediasi) ada di mesin pemindai.

**Alur**

- `POST /verifikasi/init` → token + instruksi kepemilikan (DNS/well-known)
- `POST /verifikasi/cek` → cek bukti; tandai domain terverifikasi
- `POST /scan` → mulai scan (domain wajib terverifikasi; mode `recon`/`aktif`)
- `GET /scan` → daftar scan
- `GET /scan/:id/laporan` → laporan Markdown + remediasi
- `GET|POST /scan/:id/temuan/:fid/retest` → riwayat / mulai uji ulang (hasilnya memperbarui status perbaikan)
- `GET /scan/:id/chat-status` → apakah Main Agent sedang bekerja (portal: `/api/keamanan/[id]/chat-status`)
- Perbaikan per temuan: lihat [Remediasi](#remediasi)

**Tidak boleh**

- Memindai domain yang kepemilikannya belum terbukti (mesin pemindai menolak dengan 403).
- Memegang atau meneruskan kunci tanda tangan apa pun.

**Env**: `SERVICE_AUTH_SECRET` (≥32 char, dibagi dengan portal), `SCAN_ENGINE_URL`
(mis. `http://127.0.0.1:8787`), opsional `SCAN_ENGINE_TOKEN` (Bearer untuk API mesin pemindai),
`DATA_DIR` (default `.data`, berisi `remediation.db`), `AI_ASSISTANT_URL` + `AI_ASSISTANT_SECRET` (untuk draf langkah
perbaikan; tanpa itu draf menjawab 503 dan fitur lain tetap jalan), `PORT` (default 4180), `HOST` (default 127.0.0.1).

Hanya peran **pemerintah** yang boleh memakai route selain `/health`.

## Remediasi

Setiap temuan punya catatan perbaikan di `remediation.db` (SQLite, `src/remediation.ts`), dikunci per pemindaian dan
temuan (`finding_id` mesin, atau `id` bila tidak ada). Baris dibuat saat temuan pertama kali terlihat.

| Field        | Isi                                                                                                                                                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`     | `open` → `in_progress` → `ready_for_retest` → `verified_fixed` \| `still_vulnerable`                                                                                                              |
| `owner`      | teks bebas ≤ 120 karakter, mis. "TI kampus", "vendor SIAKAD"                                                                                                                                      |
| `deadline`   | `YYYY-MM-DD` (WIB) = pertama terlihat + 3 / 7 / 30 / 90 hari untuk critical / high / medium / low; petugas boleh mengubahnya (`deadlineSetBy: officer`), `null` mengembalikannya ke hitungan kode |
| `overdue`    | dihitung: lewat tenggat dan belum `verified_fixed`                                                                                                                                                |
| `notes`      | ≤ 4.000 karakter                                                                                                                                                                                  |
| `history`    | setiap perubahan: `at`, `actor` (login pemerintah dari token, atau `engine` untuk hasil uji ulang), `action`, `from`, `to`, `note`                                                                |
| `lastRetest` | uji ulang terakhir yang sudah diterapkan (id, verdict, waktu, ringkasan)                                                                                                                          |
| `draft`      | draf langkah perbaikan tersimpan dalam bahasa yang diminta (`draftLocales` = bahasa yang sudah ada)                                                                                               |

**Perpindahan status.** Petugas hanya boleh: `open → in_progress`, `in_progress → ready_for_retest | open`,
`ready_for_retest → in_progress`, `still_vulnerable → in_progress | ready_for_retest`, `verified_fixed → in_progress`.
`verified_fixed` dan `still_vulnerable` **tidak bisa** diberikan manual (409 `invalid_transition`); hanya hasil uji ulang
mesin: `fixed` → `verified_fixed`, `reproduced` → `still_vulnerable`, `inconclusive` → `ready_for_retest` dengan catatan
di riwayat. Hasil diterapkan sekali per uji ulang (urut id) setiap kali daftar uji ulang dibaca. Memulai uji ulang
memindahkan `open`/`in_progress`/`still_vulnerable` ke `ready_for_retest`.

**Endpoint** (token layanan, hanya pemerintah; `locale` = `en` bawaan atau `id`, untuk draf):

- `GET /scan/:id/remediation?locale=` → semua temuan pemindaian (urutan mesin), hasil uji ulang terbaru diterapkan dulu
- `GET /scan/:id/temuan/:fid/remediation?locale=` → satu temuan
- `PATCH /scan/:id/temuan/:fid/remediation` `{status?, owner?, deadline?, notes?}` → keadaan baru; field lain 400,
  perpindahan terlarang 409 (`{error, code}`)
- `POST /scan/:id/temuan/:fid/remediation/draft` `{locale?, regenerate?}` → `{draft, state}`. Draf tersimpan dalam bahasa
  itu dikembalikan (`cached: true`); bila belum ada atau `regenerate: true`, scanner mengambil detail temuan dari mesin,
  mengirimnya ke `services/ai-assistant` `POST /remediation/draft` (dengan `locale`, `fresh` untuk regenerate) memakai
  token pengguna yang sama, lalu menyimpan hasilnya. AI tidak pernah mengubah status. Tanpa `AI_ASSISTANT_URL`: 503.

Portal: tab Temuan di `/pemerintah/keamanan/[id]` (bagian Perbaikan per kartu, ringkasan diperbaiki / lewat tenggat /
menunggu uji ulang, ekspor "Remediation plan" CSV/PDF di `/pemerintah/keamanan/[id]/ekspor?format=csv|pdf`).
