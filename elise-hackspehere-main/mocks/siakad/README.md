# mocks/siakad

Tiruan database akademik kampus yang dibaca `services/campus-adapter`. **Simulasi.**

Data awal: `KSA/S1-INFORMATIKA` (3 mahasiswa × 3 MK di semester `20251` dan 2 MK di `20242`; satu mahasiswa sudah diyudisium di `20251`) dan `KSB/S1-SISTEM-INFORMASI` (2 mahasiswa × 2 MK di `20251`).

| Endpoint                                                     | Isi                                                                                                             |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `GET /grades?program=&semester=`                             | nilai per prodi + semester (`nim, courseCode, credits, letter, score, version`)                                 |
| `GET /graduations?program=&semester=`                        | keputusan yudisium (`nim, semester, gpa`)                                                                       |
| `GET /students/:nim?program=`                                | seluruh nilai mahasiswa di semua semester (dengan nama MK) + keputusan yudisiumnya                              |
| `POST /grades` `{program, semester, nim, courseCode, score}` | ubah nilai: huruf dihitung ulang, `version` + 1 (memicu revisi)                                                 |
| `POST /graduations` `{program, semester, nim, gpa?}`         | catat yudisium; tanpa `gpa`, IPK dihitung dari semua nilai sampai semester itu; satu kali per mahasiswa         |
| `GET /students?program=`                                     | daftar mahasiswa prodi dengan profil: email kampus, prodi, fakultas, jenjang, angkatan, status                  |
| `GET /students/:nim/photo?program=`                          | pas foto (SVG placeholder yang dibuat dari NIM dan nama, selalu byte yang sama; tanpa foto sungguhan)           |
| `POST /students/:nim/status` `{program, status}`             | ubah status: `aktif`, `cuti`, `keluar` (`lulus` hanya dari yudisium)                                            |
| `GET /courses?program=`                                      | katalog mata kuliah prodi: `courseCode, courseName, credits` (dari semua nilai yang ada)                        |
| `POST /grades/import` `{program, rows}`                      | impor nilai massal (unggahan CSV kampus); wajib `Authorization: Bearer <token impor prodi itu>`, lihat di bawah |

`GET /students/:nim` juga membawa `profile` (`email, prodi, fakultas, jenjang, angkatan, status`). Status `lulus` dihitung dari keputusan yudisium; `keluar` mengalahkannya. Email kampus memakai domain `.example` (simulasi). Data ini dipakai campus-adapter untuk KTM digital; tanggal lahir, NIK, dan alamat sengaja tidak ada.

### Impor nilai massal

Satu-satunya penulisan yang butuh token: `IMPORT_TOKENS` (JSON `{"<kode prodi>": "<token>"}`) memberi setiap prodi tokennya sendiri; prodi tanpa token tidak bisa mengimpor (401), dan token prodi lain ditolak. `rows`: `[{semester, nim, courseCode, courseName, credits, letter, score}]`, maksimal 5.000 baris. Setiap baris dicek lagi di sini (NIM mahasiswa prodi itu, semester `YYYYS` dengan S = 1/2/3, kode MK, SKS 1–6, skor 0–100, huruf sesuai skala skor, nama dan SKS sama dengan katalog untuk kode MK yang sudah ada, tidak ganda). Satu baris salah → seluruh batch ditolak (400, `errors: [{index, error}]`); bila sah, ditulis dalam satu transaksi: nilai baru versi 1, skor yang berubah `version` + 1 (sama seperti edit SIAKAD, jadi semester yang sudah dilaporkan menjadi revisi), baris yang sama persis tidak mengubah apa pun. Jawaban: `{program, inserted, updated, unchanged}`.

Keputusan yudisium masuk ke laporan semester berikutnya dari kampus sebagai record `YUDISIUM`, sehingga diperiksa PDDikti seperti nilai biasa.

```sh
DATA_DIR=.data PORT=4101 IMPORT_TOKENS='{"KSA/S1-INFORMATIKA":"…"}' pnpm start
```

Kode: `createApp({ dbPath, importTokens? })`, `start()`, `gpaOf()`.
