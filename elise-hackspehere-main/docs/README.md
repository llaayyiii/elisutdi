# docs

- `features.md` katalog fitur lengkap (English): peran, fitur per area, kontrak, AI, kata status
- `blockchain.md` riset jaringan blockchain ELISE: konsorsium Besu QBFT, anchoring ke Base Sepolia, mekanisme tiap kontrak, verifikasi tanpa memercayai server, plus teks siap pakai untuk landing page (EN/ID)
- `istilah.md` satu daftar kata status dan aturan bahasa untuk semua teks yang dibaca orang (portal, verifier, launcher)
- `architecture/` diagram dan alur antar-service (HTML mandiri dari Archify; sumbernya `candidate.json` di folder yang sama)
  - [Gambaran umum](architecture/overview/elise-overview.html), [frontend](architecture/frontend/elise-frontend.html), [backend](architecture/backend/elise-backend.html), [kontrak](architecture/contracts/elise-contracts.html)
  - [Gambaran umum (landscape, untuk slide)](architecture/overview-landscape/elise-overview-landscape.html), PNG/SVG di folder yang sama
  - [Kontrak ELISE: on-chain vs off-chain (untuk slide)](architecture/chain-flow/elise-chain-flow.html): semua smart contract ELISE, data asli yang tetap off-chain, dan mekanisme tiap kontrak; PNG/SVG di folder yang sama
  - [Alur anchoring](architecture/anchoring-flow/elise-anchoring-flow.html): blok konsorsium Besu QBFT ke `AnchorRegistry` di Base Sepolia, lalu state proof di verifier publik
  - [Alur tata kelola dan pembayaran](architecture/governance-payment-flow/elise-governance-payment-flow.html): usulan dewan bertimelock, jeda darurat, bank mencatat dan kampus membukukan, cek kwitansi
  - [Alur AI](architecture/ai-flow/elise-ai-flow.html): pemanggil, `ai-assistant`, pagar `ai-guard`, provider Featherless, dan jalur pemindai → Cyfind dengan draf remediasi
- `threat-model/` ancaman, kontrol, asumsi kepercayaan, kepemilikan kunci
- `decisions/` catatan keputusan (ADR): mis. kenapa tanpa token, kenapa Besu, kenapa anchor ganda
