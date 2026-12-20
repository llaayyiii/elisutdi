# mocks/neo-feeder

Tiruan web service Neo Feeder PDDikti. **Simulasi.** Bentuk sama dengan WS JSON Feeder:
`POST /ws/live2.php {act, token, ...}` → `{error_code, error_desc, data}`.

| `act`                                                                  | Akun                              | Isi                                                           |
| ---------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------- |
| `GetToken` `{username, password}`                                      | semua                             | token HMAC, berlaku 10 menit                                  |
| `InsertNilaiPerkuliahanKelas` `{record: {program, semester, records}}` | kampus                            | hanya untuk prodi akunnya sendiri (selain itu `104`)          |
| `GetListKirimanNilai` `{filter?: {program, semester, after_id}}`       | `PDDIKTI`, `PUSLAPDIK`, `PEMPROV` | daftar kiriman `{id, program, semester, count, submitted_at}` |
| `GetDetailNilaiPerkuliahanKelas` `{filter: {id}}`                      | `PDDIKTI`, `PUSLAPDIK`, `PEMPROV` | record lengkap satu kiriman                                   |

`PUSLAPDIK` (KIP Kuliah) dan `PEMPROV` (beasiswa pemerintah provinsi) adalah akun pemerintah yang hanya membaca, dipakai masing-masing instance `services/kip-service` untuk memeriksa penerima dari laporan yang disepakati.

Kode galat: `1` permintaan tidak valid, `2` tidak ditemukan, `100` token tidak valid, `103` login salah, `104` tidak berhak.

## Env

- `FEEDER_PASSWORDS`: satu rahasia per akun (kode prodi, `PDDIKTI`, `PUSLAPDIK`, dan `PEMPROV`), JSON `{"PDDIKTI":"…"}` atau `PDDIKTI=…,KSA/S1-INFORMATIKA=…`. Akun yang tidak tercantum tidak bisa login. Dibandingkan secara timing-safe.
- `FEEDER_TOKEN_SECRET` (opsional, default acak per proses), `DATA_DIR`, `PORT` (4102), `HOST`.
- `FEEDER_ALLOW_TAMPER=1`: **khusus uji.** Mengaktifkan `POST /__test/tamper {program, semester, enabled}`; selama aktif, `GetDetail…` menyajikan data yang diubah (mensimulasikan data berubah antara kampus dan PDDikti). Tanpa flag ini endpoint tidak ada.
