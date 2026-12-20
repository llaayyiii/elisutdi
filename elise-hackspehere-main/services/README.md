# services

Satu service per lembaga. Aturan bersama:

- Setiap service hanya membaca kuncinya sendiri dari env/HSM-nya; tidak ada file env bersama.
- Semua penulisan chain melewati `packages/chain` + kunci service itu.
- Antar-service berkomunikasi lewat API, tidak berbagi database.
