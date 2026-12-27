# Setup Supabase untuk `apps/web` (Vercel)

Database lokal SQLite (`node:sqlite`) tidak persisten di Vercel serverless. Saat `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` (atau `SUPABASE_SECRET_KEY`) diisi, portal otomatis memakai **Supabase (PostgreSQL via PostgREST)**; tanpa variabel itu, portal tetap memakai SQLite lokal untuk `pnpm demo` dan unit test.

## Langkah Setup

1. Buat project baru di [Supabase](https://supabase.com/dashboard).
2. Buka **SQL Editor**, salin isi [`schema.sql`](./schema.sql), lalu klik **Run**.
   Script ini idempotent (aman dijalankan ulang), mengaktifkan **Row Level Security (RLS)** di semua tabel, dan membuat fungsi RPC atomik untuk tautan sandi sekali pakai, registrasi dompet, dan pembaruan sesi.
3. Ambil kredensial dari **Project Settings → API**:
   - **Project URL** (`https://<project-ref>.supabase.co`)
   - **Secret key** (`sb_secret_...`) atau legacy **`service_role` key** (`eyJ...`) — **jangan** gunakan `anon` / `publishable` key karena RLS menutup akses anon.
4. Tambahkan di **Vercel → Settings → Environment Variables**:

| Variabel                    | Nilai                                                                   |
| --------------------------- | ----------------------------------------------------------------------- |
| `SUPABASE_URL`              | `https://<project-ref>.supabase.co`                                     |
| `SUPABASE_SERVICE_ROLE_KEY` | `sb_secret_...` atau legacy `service_role` key *(bisa juga `SUPABASE_SECRET_KEY`)* |
| `ELISE_SESSION_SECRET`      | string acak minimal 32 karakter *(wajib agar sesi konsisten di Vercel)* |
| `ELISE_DEMO`                | `1` untuk menampilkan & mengisi akun demo *(default aktif di Vercel)*   |
| `ELISE_DEMO_PASSWORD`       | *(opsional)* sandi akun demo, default `elise2026`                       |

5. Redeploy project di Vercel. Pada request pertama, akun demo otomatis di-seed ke tabel `public.users` dan `public.wallet_contexts` di Supabase jika `ELISE_DEMO=1`.
