# Proxy RPC konsorsium publik (`/rpc`)

Verifier publik (`verify.utdi.me`) berjalan di browser dan membaca chain konsorsium (Besu) lewat `POST <origin verifier>/rpc`. Proxy itu dilayani oleh `infra/deploy/public-shim.mjs`, preload launcher di server (`node --import ~/elise/public-shim.mjs infra/local/src/main.ts …` di `~/elise/run.sh`). Shim yang sama juga mengisi origin publik portal, verifier, dan penjelas AI dari `~/.config/elise/public.env`.

## Apa yang dilayani

Hanya bacaan yang dibuat verifier sendiri (`packages/credentials/src/reads.ts`, `@elise/stateproof`). Aturannya ada di `infra/deploy/public-rpc-policy.mjs` (`isAllowed(request, deployment)`), diuji di `infra/deploy/test/public-rpc-policy.test.mjs`:

| Metode                                          | Dibolehkan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eth_call`                                      | Hanya ke kontrak ELISE dan hanya selector yang dipanggil verifier: `AcademicAnchor` `programIssuer`, `history`, `alignedRoot`, `status`, `verifyRecord`; `DiplomaSBT` `credential`, `ownerOf`; `DocumentRegistry` `recordsOf`; `StudentCardRegistry` `card`, `state`; `PaymentLedger` `entry`, `refund`; `EducationFund` `disbursement`, `funds`. Tanpa state/block override.                                                                                                                                                                                 |
| `eth_getProof`                                  | `DiplomaSBT`, `StudentCardRegistry`, `AcademicAnchor`, `DocumentRegistry` (bukti ijazah, KTM, nilai, berkas terhadap blok yang di-anchor; datanya sudah terbaca lewat `eth_call` di atas). `PaymentLedger` dan `EducationFund` hanya di slot kunci bergaram yang baru saja dibaca klien yang sama lewat `eth_call` (`entry`/`refund`/`disbursement`/`funds`, berlaku 10 menit; slot dihitung dengan fungsi `@elise/stateproof` yang sama), sehingga daftar kwitansi per prodi tidak bisa ditelusuri lewat proof mentah. Paling banyak 32 slot per permintaan. |
| `eth_getBlockByNumber`, `eth_getBlockByHash`    | Header saja (`false`): blok penuh membuka calldata semua transaksi.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `eth_chainId`, `net_version`, `eth_blockNumber` | Ya.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Ditolak (403): `eth_getLogs` (verifier tidak membaca event konsorsium; topik event bisa memuat alamat dompet), `eth_getStorageAt`, `eth_getBalance`, `eth_getCode`, pencarian transaksi dan receipt, semua penulisan, dan semua fungsi lain. Akibatnya orang yang mengetahui alamat dompet mahasiswa tidak bisa membaca data KIP, keberatan, refund, atau atribut DID-nya lewat proxy: `ObjectionRegistry` dan `EthereumDIDRegistry` tidak dilayani sama sekali, dan bacaan `PaymentLedger`/`EducationFund` yang tersisa dikunci dengan hash bergaram (hash kwitansi, hash NIM bergaram) yang hanya bisa dihitung pemegang kwitansi.

Alamat kontrak dibaca dari file deployment konsorsium: `ELISE_CONSORTIUM_DEPLOYMENT`, atau `<--data-dir launcher>/deployments/consortium.json` (di server `~/elise-data/deployments/consortium.json`). File dibaca ulang saat berubah, jadi deploy kontrak baru langsung berlaku. Selama file belum ada, semua permintaan yang menyebut kontrak ditolak.

Batas lain tetap: 600 permintaan per menit per IP, batch paling banyak 20, body paling besar 64 KB.

Bila verifier mulai membaca fungsi baru dari konsorsium, tambahkan selectornya di `CALLS` (`public-rpc-policy.mjs`); tes membandingkan setiap selector dengan ABI di `packages/chain`.

## Pemasangan di server (sekali)

`~/elise/public-shim.mjs` dijadikan symlink ke salinan di repo, sehingga setiap deploy (`infra/deploy/deploy.sh` men-checkout `~/elise/repo`) membawa aturan terbaru. `public-shim.mjs` mengimpor `./public-rpc-policy.mjs`; Node mengikuti symlink ke lokasi aslinya, jadi impor itu ditemukan di repo.

```sh
# setelah commit ini ter-deploy ke ~/elise/repo
mv ~/elise/public-shim.mjs ~/elise/public-shim.mjs.old
ln -s ~/elise/repo/infra/deploy/public-shim.mjs ~/elise/public-shim.mjs
systemctl --user restart elise.service
```

Cek dari luar (contoh dengan origin verifier publik):

```sh
curl -s -X POST https://verify.utdi.me/rpc -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_getLogs","params":[{"fromBlock":"0x0","toBlock":"0x1"}]}'
# → 403, "method not allowed on the public read-only RPC: eth_getLogs"
```

Lalu buka satu tautan ijazah atau KTM di verifier publik: pemeriksaan harus tetap berjalan. Selama symlink belum dipasang, `deploy.sh` mencetak catatan bahwa `/rpc` masih memakai aturan lama. Kembali ke versi lama: `ln -sf ~/elise/public-shim.mjs.old ~/elise/public-shim.mjs` lalu restart.
