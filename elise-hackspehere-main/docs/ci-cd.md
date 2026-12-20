# CI/CD

Dua workflow GitHub Actions dan satu skrip deploy di server.

| Berkas                         | Kapan jalan                                                          | Isi                                                                                      |
| ------------------------------ | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `.github/workflows/ci.yml`     | setiap push ke branch mana pun, dan pull request dari fork           | gerbang kualitas `pnpm verify`, dipecah menjadi job paralel                              |
| `.github/workflows/deploy.yml` | CI sukses untuk push ke `main`, atau manual (Actions → Deploy → Run) | lewat Tailscale SSH menjalankan `infra/deploy/deploy.sh <sha>` di server, cek URL publik |
| `infra/deploy/deploy.sh`       | dipanggil deploy.yml (atau manual di server)                         | build di worktree terpisah, restart singkat, tunggu siap, rollback                       |

PR dari branch di repo ini tidak dijalankan dua kali: hasil CI dari push-nya sudah tampil di PR.

## CI: job dan perkiraan waktu

Semua job jalan paralel di `ubuntu-24.04`; push baru ke ref yang sama membatalkan run sebelumnya. Waktu total ±12–15 menit (dibatasi shard e2e).

| Job           | Isi                                                                                        | Waktu      |
| ------------- | ------------------------------------------------------------------------------------------ | ---------- |
| `lint`        | `biome check .`, `forge fmt --check`                                                       | ±1–2 mnt   |
| `typecheck`   | `next typegen` (tipe `.next/types`), lalu `pnpm typecheck`                                 | ±2 mnt     |
| `unit`        | `pnpm test` (= `pnpm -r test`)                                                             | ±2–3 mnt   |
| `contracts`   | `forge test`; hanya jika `contracts/**` atau `packages/hashing/**` (fixture) berubah       | ±2–3 mnt   |
| `build`       | `build:verifier` + `build:web`                                                             | ±3–4 mnt   |
| `e2e (1–4/4)` | 17 berkas `tests/e2e/test` dibagi round-robin ke 4 shard; portal di-build sekali per shard | ±10–15 mnt |
| `demo-smoke`  | `pnpm test:demo`; hanya push ke `main`                                                     | ±8–10 mnt  |

Shard e2e memakai `ELISE_E2E_PORTAL_BUILT=1`: `buildPortal()` di `tests/e2e/src/portal.ts` melewati `next build` bila build sudah ada (sebelumnya tiap berkas portal mem-build ulang). `pnpm verify` lokal kini juga memakainya, karena langkah "build web" sudah berjalan tepat sebelumnya. Berkas tes baru otomatis masuk salah satu shard.

Cache (`actions/cache`):

- **pnpm store**: kunci `pnpm-lock.yaml`, lalu `pnpm install --frozen-lockfile --prefer-offline`.
- **Foundry**: `foundry-rs/foundry-toolchain` dengan versi tetap (`v1.8.7`, di `.github/actions/setup/action.yml`; samakan dengan `forge` lokal karena `forge fmt --check`), di-link ke `~/.foundry/bin` karena skrip repo mencari Foundry di sana.
- **Soldeer**: `contracts/dependencies`, kunci `soldeer.lock` + `foundry.toml`.
- **forge build**: `contracts/out` + `contracts/cache`, kunci sumber `.sol` (kompilasi inkremental bila meleset).
- **Next**: `apps/web/.next/cache` (job `build` menyimpan, shard e2e hanya memulihkan).
- **Chromium**: headless shell Playwright di `~/.cache/ms-playwright`, kunci versi `playwright-core`. Shard gagal (bukan melewati tes browser) bila Chromium tidak ditemukan.

Semua action pihak ketiga di-pin ke SHA commit (versi di komentar); izin default `contents: read`.

## Deploy

1. CI sukses untuk push ke `main` → `deploy.yml` (environment `production`, satu deploy sekaligus, batas 45 menit).
2. Bila secret belum ada, job menulis catatan di ringkasan run dan selesai hijau tanpa deploy.
3. Runner masuk tailnet sebagai node ephemeral `tag:ci` (OAuth client), lalu `ssh $DEPLOY_HOST '~/elise/repo/infra/deploy/deploy.sh <sha>'`.
4. `deploy.sh`:
   - `git fetch`, lalu di worktree `~/elise/staging`: `pnpm install`, `build:web`, build verifier. Stack lama tetap melayani. Build gagal → keluar kode 1, server tidak disentuh.
   - Baru kemudian `systemctl --user stop elise.service`, `~/elise/repo` di-checkout ke commit yang sama, `pnpm install` (store sudah hangat), `forge soldeer install`, `.next` dan `infra/local/dist/verifier` hasil staging dipindah masuk (rename), service distart.
   - Siap bila baris "ELISE is ready"/"ELISE siap" muncul di journal sejak start ini, **atau** `127.0.0.1:4720/masuk`, `:4700/`, dan `:4727/health` menjawab 200 dua kali berturut-turut (dicetak mana yang terpenuhi). Batas 20 menit.
   - `~/elise/deployed.sha` dan `~/elise/previous.sha` ditulis tepat sebelum service dihentikan. Build lama disimpan di `apps/web/.next.prev`, jadi rollback tidak perlu build ulang.
   - Kode keluar: 0 siap; 1 gagal sebelum stack disentuh; 2 argumen salah; 3 stack sudah diganti tetapi tidak siap. Log: `~/elise/deploy.log`.
5. Runner mengecek `https://elise.utdi.me/masuk`, `https://verify.utdi.me/`, `https://hr-api.utdi.me/health` (12× tiap 10 detik). Kode 3 atau cek gagal → `deploy.sh --rollback`, job merah.

Downtime: ±1–3 menit (restart launcher); bila kontrak berubah, launcher men-deploy ulang dan menjalankan cerita demo (±5 menit). Deploy manual: Actions → Deploy → Run workflow (isi `ref` atau kosongkan untuk commit branch yang dipilih), atau di server `~/elise/deploy.sh <ref>` / `~/elise/deploy.sh --rollback`.

Kenapa worktree terpisah, bukan build di tempat: `next build` mengosongkan `apps/web/.next` yang sedang dibaca `next start`. `~/elise/repo` juga tidak bisa ditukar dengan direktori baru karena menyimpan state di luar git (kunci dan genesis Besu di `infra/besu/network`, di-bind-mount container Besu dengan path absolut). Build `.next` dari staging hanya berbeda di path proyek dalam `required-server-files.*`; path itu ditulis ulang saat dipindah.

## Setup satu kali

### a. Tailscale: tag dan aturan SSH

Admin console → **Access controls**, tambahkan ke policy file (gabungkan dengan bagian yang sudah ada):

```json
{
  "tagOwners": {
    "tag:ci": ["autogroup:admin"],
    "tag:elise-server": ["autogroup:admin"]
  },
  "grants": [{ "src": ["tag:ci"], "dst": ["tag:elise-server"], "ip": ["tcp:22"] }],
  "ssh": [
    { "action": "accept", "src": ["tag:ci"], "dst": ["tag:elise-server"], "users": ["lana"] },
    { "action": "accept", "src": ["autogroup:member"], "dst": ["tag:elise-server"], "users": ["lana"] }
  ]
}
```

- Bagian `grants` tidak perlu bila policy masih "izinkan semua" bawaan.
- Aturan SSH dari node bertag harus menuju tag, jadi server perlu tag `tag:elise-server`. Admin console → **Machines** → server → **Edit ACL tags**, atau di server `sudo tailscale up --advertise-tags=tag:elise-server --ssh` (`tailscale up` meminta semua flag non-default yang sudah dipakai ikut ditulis; salin dari pesan galatnya).
- Setelah diberi tag, server bukan lagi milik akun pribadi: aturan `autogroup:self` tidak berlaku lagi, karena itu ada aturan kedua untuk SSH dari perangkat sendiri. Bila server memakai Funnel (`~/elise/funnel.sh`), tambahkan juga `"nodeAttrs": [{ "target": ["tag:elise-server"], "attr": ["funnel"] }]`.
- Tailscale SSH harus aktif di server (sudah: `RunSSH: true`; bila belum, `sudo tailscale set --ssh`).

### b. OAuth client

Admin console → **Settings → OAuth clients → Generate OAuth client**: scope **Auth Keys → Write** (`auth_keys`; di console versi lama juga **Devices → Core → Write**) dengan tag `tag:ci`. Simpan client ID dan secret. Node runner dibuat ephemeral dan hilang sendiri setelah job.

### c. GitHub secrets dan variables

Repo → **Settings → Secrets and variables → Actions**:

- Secrets: `TS_OAUTH_CLIENT_ID`, `TS_OAUTH_SECRET`, `DEPLOY_HOST` (`lana@lana-b760m-pro-rs`).
- Variables (opsional, ini nilai bawaannya): `HEALTH_URL_PORTAL` = `https://elise.utdi.me/masuk`, `HEALTH_URL_VERIFIER` = `https://verify.utdi.me/`, `HEALTH_URL_API` = `https://hr-api.utdi.me/health`.

### d. Environment `production` (opsional)

Repo → **Settings → Environments → New environment** `production`. Tambahkan **Required reviewers** bila setiap deploy harus disetujui dulu, dan batasi **Deployment branches** ke `main`. Secret di atas boleh dipindah ke environment ini.

### e. Server

Sekali, setelah perubahan ini ada di `main` (jalankan skrip baru langsung, jadi deploy pertama pun tanpa build di tempat):

```sh
git -C ~/elise/repo fetch origin
git -C ~/elise/repo show origin/main:infra/deploy/deploy.sh > /tmp/elise-deploy.sh
bash /tmp/elise-deploy.sh origin/main
mv ~/elise/deploy.sh ~/elise/deploy.sh.old
ln -s ~/elise/repo/infra/deploy/deploy.sh ~/elise/deploy.sh
```

Worktree `~/elise/staging` (node_modules berupa hardlink dari store pnpm, plus `.next/cache`) dibuat otomatis pada deploy pertama.

### f. Proxy RPC publik

`~/elise/run.sh` mem-preload `~/elise/public-shim.mjs` (origin publik dan proxy baca-saja `POST <verifier>/rpc`). Jadikan symlink ke salinan di repo supaya ikut setiap deploy; aturannya (hanya bacaan yang dibuat verifier, tanpa `eth_getLogs`) dan langkah pasangnya ada di [deployments/public-proxy.md](deployments/public-proxy.md):

```sh
mv ~/elise/public-shim.mjs ~/elise/public-shim.mjs.old
ln -s ~/elise/repo/infra/deploy/public-shim.mjs ~/elise/public-shim.mjs
systemctl --user restart elise.service
```

Selama belum dipasang, `deploy.sh` mencetak catatan di log deploy.
