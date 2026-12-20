# packages/service-auth

Token singkat dari portal (`apps/web`) ke layanan lembaga (`campus-adapter`, `pddikti-attester`, `bank-gateway`, `kip-service`, `identity-relayer`, `governance`). Hanya Node (`node:crypto`), tanpa dependensi.

## Format

JWT HS256: `base64url(header).base64url(klaim).base64url(HMAC-SHA256)`.

| Klaim        | Isi                                                                                                                                                                                                                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sub`        | login pengguna di portal                                                                                                                                                                                                                                                                                          |
| `role`       | `admin`, `dosen`, `mahasiswa`, atau `pemerintah`                                                                                                                                                                                                                                                                  |
| `program`    | wajib untuk `admin`, `dosen`, `mahasiswa`                                                                                                                                                                                                                                                                         |
| `nim`        | wajib untuk `mahasiswa`                                                                                                                                                                                                                                                                                           |
| `perms`      | opsional, hanya untuk `pemerintah`: hak tambahan yang diputuskan portal, saat ini hanya `superadmin` (pemegang tata kelola)                                                                                                                                                                                       |
| `aud`        | layanan tujuan: `campus-adapter:<kode prodi>` (`campusAudience`), `pddikti-attester` (`ATTESTER_AUDIENCE`), `bank-gateway` (`BANK_GATEWAY_AUDIENCE`), `kip-service` (`KIP_AUDIENCE`), `anchoring-job` (`ANCHORING_AUDIENCE`), `identity-relayer` (`IDENTITY_AUDIENCE`), atau `governance` (`GOVERNANCE_AUDIENCE`) |
| `iat`, `exp` | detik unix; masa berlaku default 60 detik, paling lama 300                                                                                                                                                                                                                                                        |
| `jti`        | acak per token                                                                                                                                                                                                                                                                                                    |

Setiap layanan punya **secret sendiri** (`SERVICE_AUTH_SECRET`, minimal 32 karakter) yang hanya diketahui layanan itu dan portal. Token untuk satu layanan tidak berlaku di layanan lain: secret-nya beda dan `aud`-nya beda. Secret wajib: layanan yang tidak punya secret, atau secret-nya terlalu pendek, berhenti saat start (`secretFromEnv`).

## Pemeriksaan (`verifyServiceToken`)

1. Tanda tangan dibandingkan dengan `timingSafeEqual`.
2. Header harus `alg: HS256` (token `none` atau algoritma lain ditolak walau tanda tangannya cocok).
3. `aud` harus sama persis dengan audiens layanan.
4. `exp - iat` ≤ 300 detik, `iat` tidak di masa depan, `exp` belum lewat (toleransi jam 5 detik).
5. Bentuk klaim: peran dikenal, prodi/NIM ada bila perannya membutuhkan, `perms` hanya berisi hak yang dikenal dan hanya pada token `pemerintah`.

Hasilnya `{ok: true, claims}` atau `{ok: false, reason}`; fungsi ini tidak pernah melempar untuk token yang buruk (hanya untuk secret yang terlalu pendek, yaitu salah konfigurasi).

## Ekspor

| Ekspor                                                                                                                                                                                           | Isi                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `signServiceToken(secret, {sub, role, program?, nim?, aud}, {ttlSec?})`                                                                                                                          | buat token (dipakai portal dan tes)                                                       |
| `verifyServiceToken(token, {secret, audience})`                                                                                                                                                  | periksa token                                                                             |
| `bearerToken(header)`, `authenticate(header, {secret, audience})`                                                                                                                                | ambil token dari `Authorization: Bearer`; `authenticate` melempar `ServiceAuthError(401)` |
| `isStaffOf(claims, program, roles?)`, `isStudent(claims, program, nim)`, `hasPermission(claims, perm)`, `forbidden(pesan)`                                                                       | bantuan aturan izin; `forbidden` = `ServiceAuthError(403)`                                |
| `secretFromEnv(env, layanan)`, `assertSecret(secret)`                                                                                                                                            | baca dan periksa `SERVICE_AUTH_SECRET` saat start; kosong atau pendek → galat             |
| `campusAudience(program)`, `ATTESTER_AUDIENCE`, `BANK_GATEWAY_AUDIENCE`, `KIP_AUDIENCE`, `ANCHORING_AUDIENCE`, `IDENTITY_AUDIENCE`, `GOVERNANCE_AUDIENCE`, `ROLES`, `PERMISSIONS`, `MAX_TTL_SEC` | konstanta                                                                                 |

Aturan izin per endpoint ditulis di layanan masing-masing (lihat README `campus-adapter`, `pddikti-attester`, `bank-gateway`, dan `kip-service`).

```sh
corepack pnpm@10 --filter @elise/service-auth test
```
