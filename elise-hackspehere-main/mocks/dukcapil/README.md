# mocks/dukcapil

Tiruan layanan verifikasi data kependudukan (Dukcapil) untuk pengikatan NIK. **Simulasi.**

Klien mengirim NIK, nama, dan tanggal lahir; jawabannya hanya **cocok** atau **tidak cocok**. Tidak ada data yang dikembalikan (nama, alamat, atau keterangan "NIK ada tetapi nama berbeda"), dan isi permintaan tidak pernah dicatat atau disimpan.

| Endpoint                                    | Klien                     | Isi                                                                                 |
| ------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------- |
| `POST /verifikasi` `{nik, name, birthDate}` | kunci klien (`x-api-key`) | `{"match": true}` bila ketiganya milik satu penduduk, selain itu `{"match": false}` |
| `GET /health`                               | terbuka                   | `{"ok": true}`                                                                      |

Nama dibandingkan tanpa membedakan huruf besar, tanda baca, dan spasi ganda; tanggal lahir `YYYY-MM-DD`.

## Data simulasi

Kelima mahasiswa demo (`DEMO_RESIDENTS`). Kode wilayah `99` tidak ada di Indonesia, jadi NIK ini tidak mungkin milik orang sungguhan. Digit 7–12 memuat tanggal lahir (DDMMYY, perempuan +40 pada tanggal) seperti NIK asli.

| NIK                | Nama           | Tanggal lahir |
| ------------------ | -------------- | ------------- |
| `9901010207050001` | Ahmad Fauzi    | 2005-07-02    |
| `9901015403050002` | Siti Rahmawati | 2005-03-14    |
| `9901022111050003` | Dimas Pratama  | 2005-11-21    |
| `9902014901050004` | Putri Lestari  | 2005-01-09    |
| `9902013012040005` | Bagus Saputra  | 2004-12-30    |

## Env

- `DUKCAPIL_CLIENTS` (wajib): kunci per klien, `identity-relayer=…` (minimal 16 karakter). Tanpa klien, mock tidak mau start: layanan ini tidak pernah terbuka.
- `PORT` (4721), `HOST`.

Kode: `createApp(config)`, `check()`, `configFromEnv()`, `start()`, `DEMO_RESIDENTS`.
