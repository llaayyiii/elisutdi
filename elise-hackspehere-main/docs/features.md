# ELISE features

ELISE is a blockchain trust layer for Indonesian higher-education reporting. Each study program (prodi) and PDDikti
independently compute a Merkle root of the same semester grade report (the campus from its SIAKAD, PDDikti from what
arrived through Neo Feeder) and both seal it on a permissioned consortium chain (Hyperledger Besu QBFT) with
commit-reveal. Matching roots make the report **Verified**; different roots make it **Data differs** (dual
attestation). Diplomas, student ID cards (KTM), payments, scholarships, documents, objections and governance decisions
are then anchored to those agreed reports. Only hashes, salted commitments and signatures go on-chain; names, NIM, NIK,
grades, amounts and files stay off-chain with the institution that owns them, in line with UU PDP (Law 27/2022 on
personal data protection). Consortium block hashes are copied to Base Sepolia so anyone can check that history was not
rewritten.

This catalogue is derived from the code (`apps/`, `services/`, `contracts/src`, `packages/`). For how to run it see the
[README](../README.md); for the AI threat model see [ai.md](ai.md), for the chain and privacy threat model [threat-model/](threat-model/README.md); for status words see [istilah.md](istilah.md).

## Live demo

| Service                  | URL                                                                                                           | Notes                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Portal                   | https://elise.utdi.me                                                                                         | Demo logins `superadmin`, `admin.ksa`, `admin.ksb`, `pddikti`, `2305110002` (Siti), `2305110003` (Dimas); password `elise2026`. EN/ID toggle |
| Public verifier          | https://verify.utdi.me                                                                                        | Checks grade proofs, diplomas, KTM, receipts and documents in the browser                                                                    |
| AI explanation API       | https://api-v1.utdi.me                                                                                        | `POST /public/verification/explain`, only callable from verify.utdi.me                                                                       |
| Employer verify API      | https://hr-api.utdi.me                                                                                        | `POST /v1/verify`, `POST /v1/verify/batch`; spec at [/openapi.yaml](https://hr-api.utdi.me/openapi.yaml)                                     |
| Public chain (Base Sep.) | [AnchorRegistry on BaseScan](https://sepolia.basescan.org/address/0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1) | Consortium block fingerprints                                                                                                                |

All data on the demo is simulated, and demo mode (`ELISE_DEMO=1`) lets anyone sign in with the accounts above. The
**View as** switch in the header jumps between the Kampus, Pemerintah and Mahasiswa personas without a password.

## Roles

The portal has three personas (`apps/web/lib/permissions.ts`); institutions outside the portal act through their own
service and key. The portal itself holds **no chain keys**: every write goes to the service of the institution that is
allowed to make it, which checks a short-lived, per-service signed token and decides again.

| Role                                                        | Portal account                                                       | Can do                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Kemdikti superadmin** (Pemerintah)                        | `superadmin` (role `pemerintah`, agency `KEMDIKTI`, superadmin flag) | Sole member of the `GovernanceCouncil` and the guardian: propose / approve / hold / execute / cancel council proposals, emergency pause, onboard new programs and their first admin, issue and revoke employer API keys. Also processes the PDDikti queue. Everything any government account can read |
| **PDDikti attester** (Pemerintah)                           | `pddikti` (agency `PDDIKTI`)                                         | Process the Neo Feeder queue (recompute and seal roots via `pddikti-attester`), read program status, payment audit, identity stats, governance, scholarships, Ask the data, web security scanner                                                                                                      |
| **Other government officers** (LLDIKTI, Puslapdik, Pemprov) | `lldikti`, `puslapdik`, `pemprov`                                    | Read-only on queue, status, audit and governance. A funder's officers (Puslapdik for KIP Kuliah, Pemprov for the provincial scholarship) manage only their own funds: create funds and batches, approve, disburse, open application windows, decide applications                                      |
| **Campus admin** (Kampus)                                   | `admin.ksa`, `admin.ksb`                                             | Grades and CSV import, reporting and revisions, graduation (yudisium), issue/revoke diplomas, issue/renew/revoke KTM, approve student photos, documents, answer and resolve objections, book payments, refunds, publish fees, verify scholarship applications, manage own program's staff accounts    |
| **Campus staff / lecturer** (Kampus)                        | `dosen.ksa`                                                          | Read-only view of the campus pages                                                                                                                                                                                                                                                                    |
| **Student** (Mahasiswa)                                     | NIM, e.g. `2305110002`                                               | See own grades and share proofs, file grade objections, hold and share the diploma and KTM, bind NIK to a DID, pay fees and get receipts, confirm refunds and scholarship money received, apply for scholarships, ask the Assistant. Signs with a wallet in the browser                               |
| **Partner bank**                                            | none (service `bank-gateway`, key `BANK`)                            | Records settled payments and refunds on `PaymentLedger`, settles scholarship payouts on `EducationFund`, notifies the campus                                                                                                                                                                          |
| **Public / employer (HR, BKN, CPNS portals)**               | none                                                                 | Verify any shared proof at verify.utdi.me, read `/transparansi`, call the employer API with a key issued by the superadmin                                                                                                                                                                            |

## Features

Routes below are portal routes (`apps/web/app/(portal)/…`) unless marked as verifier (`apps/verifier`) or a service
endpoint (`services/<name>`). "Campus key" is the program's `programIssuer` key held by that program's `campus-adapter`.

### 1. Academic reporting and dual attestation

| Feature                | Who                 | Where                                                                  | On-chain                                                                                             | Off-chain                                                                                      |
| ---------------------- | ------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Grades view            | Campus staff        | `/kampus/nilai` → `campus-adapter GET /siakad/grades`                  | -                                                                                                    | SIAKAD grades per semester                                                                     |
| Send report / revision | Campus admin        | `/kampus/pelaporan` → `POST /reports`                                  | `AcademicAnchor.commitRoot(programId, semester, seal, reasonHash)`, later `reveal(...)`              | Snapshot, per-student salts, Merkle tree, seal salt (campus SQLite); grades sent to Neo Feeder |
| PDDikti queue          | PDDikti, superadmin | `/pemerintah/antrean` → `pddikti-attester POST /process`, `GET /queue` | `AcademicAnchor.attestRoot(...)` then `reveal(...)`                                                  | Recomputes the tree from Neo Feeder (`GetDetailNilaiPerkuliahanKelas`)                         |
| Program status         | Government          | `/pemerintah/status`                                                   | Reads `status`, `round`, `roundProgress` (overdue, waiting on campus / PDDikti), `ObjectionRegistry` | Revisions after reporting and how many lack evidence (`GET /documents/summary`), counts only   |
| Grade proof            | Student             | `/mahasiswa/nilai` → **Copy proof link** → verifier `/nilai/#…`        | `AcademicAnchor.verifyRecord` against the agreed root                                                | Record + salt + Merkle proof travel in the URL fragment                                        |

- **Commit-reveal:** both sides commit a seal first and only reveal the root after both seals are in, so PDDikti cannot
  copy the campus root from the chain. A seal is final once either side has revealed in the round (`attestRoot`
  reverts with `RoundRevealing`), so PDDikti cannot wait for the campus reveal and re-seal the campus root; the campus,
  after PDDikti revealed, can only open a new round (a reasoned revision that clears PDDikti's seal). One address can
  never be both PDDikti (`AUTHORITY`) and a campus key (`RoleConflict`). Every re-report after the first needs a
  reason; its `keccak256` is on-chain and the reason text plus evidence are shown in the report history.
- **Guarantee:** a semester is Verified only when the campus report and the data PDDikti received are byte-identical
  under the shared leaf encoding (`packages/hashing`). Changing grades after agreement turns the status to Data differs
  and leaves a visible, reasoned revision trail; the round deadline (default 30 days) shows who has not moved.

### 2. Diplomas (VC + SBT, selective disclosure, printable)

| Feature             | Who             | Where                                                            | On-chain                                                                                                | Off-chain                                                                                            |
| ------------------- | --------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Graduation decision | Campus admin    | `/kampus/yudisium` → `POST /graduations` (optional SK upload)    | SK hash via `DocumentRegistry.record` (kind 2); the YUDISIUM record enters the next report root         | Decision in SIAKAD                                                                                   |
| Issue / revoke      | Campus admin    | `/kampus/ijazah` → `POST /diplomas`, `POST /diplomas/:id/revoke` | `DiplomaSBT.mint(holder, vcHash, programId, semester, yudisiumRecord, proof)`; `revoke(id, reasonHash)` | VC v2 signed (EIP-191) by the campus key; per-course salted digests and disclosures in the campus DB |
| Hold and share      | Student         | `/mahasiswa/ijazah`                                              | -                                                                                                       | Pick which courses to reveal; link `…/ijazah/#…` and QR                                              |
| Print / PDF         | Student, campus | `/mahasiswa/ijazah`, `/kampus/ijazah/[tokenId]`                  | -                                                                                                       | A4 landscape diploma plus optional transcript of the revealed courses, generated in the browser      |
| Verify              | Anyone          | verifier `/ijazah/#…`, employer API                              | Reads `DiplomaSBT`, `AcademicAnchor.history`; storage proven with `@elise/stateproof`                   | Everything checked in the browser                                                                    |

- The SBT is ERC-5192 (non-transferable). Minting requires the student's YUDISIUM record (grade `LULUS`, score = GPA)
  with a Merkle proof against that semester's agreed root, so a diploma can only exist for someone both the campus and
  PDDikti agreed graduated. One mint per VC hash; one active diploma per holder and per subject in a program.
- The transcript is built only from agreed report snapshots; issuing is refused if any semester is not Verified or live
  SIAKAD grades differ from what was agreed.
- The VC holds no grades, only salted per-course digests; the holder reveals courses selectively (SD-JWT style).
- **Guarantee:** the verifier checks the issuer signature against the SBT's issuer (warns if the key was rotated since),
  every source root against the agreed history (warns if revised later), each revealed course against its semester
  root, and proves the SBT storage against the last block anchored on Base Sepolia via `eth_getProof` and a recomputed
  header hash, so the consortium RPC is not trusted. Only that proven result reads **Genuine and valid**; while the
  proof is unavailable or the token was minted after the last anchor, the result reads **Verified — awaiting anchor**
  (amber, `provisional`). One changed character in the link makes verification fail.

### 3. KTM student card

| Feature                | Who                    | Where                                                                          | On-chain                                                                                                                                            | Off-chain                                                                                               |
| ---------------------- | ---------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Issue / renew / revoke | Campus admin           | `/kampus/ktm` → `POST /cards`, `/cards/:id/renew`, `/cards/:id/revoke`         | `StudentCardRegistry.issue(programId, cardHash, holder, validUntil, semester, enrolmentRecord, proof, replaces)`, `renew`, `revoke(id, reasonHash)` | Card claims with per-field salts, campus-key signature, photo reference                                 |
| Photo approval         | Student → campus admin | `/mahasiswa/ktm` (Photo card) → `POST /photos`; `/kampus/ktm` approve / reject | Only the photo's SHA-256 inside the signed card                                                                                                     | Photo encrypted (AES-256-GCM) at the campus, visible only to the student and program staff              |
| My student ID          | Student                | `/mahasiswa/ktm`                                                               | -                                                                                                                                                   | Front/back SVG; choose disclosed fields (NIM and email hidden by default); PNG 300 dpi, ID-1 PDF, print |
| Verify                 | Anyone                 | verifier `/ktm/#…` (+ **Match the photo**), employer API                       | Reads `StudentCardRegistry.card/state`; proven against the anchored block with `proveCard`                                                          | Photo file hashed in the browser                                                                        |

- **Guarantee:** "active student" is proven on-chain: a card can only be issued with one of the student's grade records
  (not YUDISIUM) from a Verified report, at most `maxValidity` (default 365 days, set by the council) after that
  semester was agreed. One valid card per subject and per wallet in a program; a new card replaces the old one.
  States: Active, Expired, Revoked (with reason hash), Replaced. Tampered links read as fake. An active card not yet
  proven at the anchored block reads **Verified — awaiting anchor**, like a diploma.

### 4. Payments, kwitansi and scholarships

| Feature                  | Who                       | Where                                                                                                   | On-chain                                                                                                                                                       | Off-chain                                                                                                                          |
| ------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Official fees            | Campus admin              | `/kampus/pembayaran` (Fees) → `POST /fees`                                                              | `FeeSchedule.publish(programId, year, feeType, golongan, amount, effectiveFrom, reasonHash)`; versions never overwritten                                       | Reason text in the campus DB                                                                                                       |
| Pay a bill               | Student                   | `/mahasiswa/pembayaran` (virtual account at the simulated bank)                                         | Bank: `PaymentLedger.settle(programId, receipt, feeType)`; campus: `book(...)`                                                                                 | Salted `receiptHash` v2 (`ref` from the bank); bank flags `TARIF_TIDAK_SESUAI`, `TARIF_BELUM_TERBIT`, `BAYAR_GANDA` (non-blocking) |
| Campus payment book      | Campus staff              | `/kampus/pembayaran` (**Book**, refunds, kwitansi)                                                      | Chain is the reference; rows missing from the campus book stay visible                                                                                         | `payments.db` at the campus                                                                                                        |
| Refund and confirmation  | Campus admin → student    | `bank-gateway POST /refunds`; student **Confirm refund received**                                       | `PaymentLedger.recordRefund(...)`; `confirmRefund(...)` with the student's EIP-712 signature                                                                   | Amount salt handed to the recipient only                                                                                           |
| Payment audit            | Government                | `/pemerintah/pembayaran` → `bank-gateway GET /audit`                                                    | Reads `PaymentLedger`                                                                                                                                          | Payer identity masked on clean rows                                                                                                |
| Kwitansi (receipt)       | Student, campus, govt     | `/…/pembayaran/kwitansi/[receipt]` (payment, `?jenis=refund`), `/mahasiswa/beasiswa/bukti`              | Verifier recomputes the receipt hash and reads `PaymentLedger.entry/refund` or `EducationFund.disbursement`                                                    | Printable A4 / PDF with QR to verifier `/kwitansi/#…`                                                                              |
| Funds and batches        | Funder officers           | `/pemerintah/beasiswa` → `kip-service` (`/funds`, `/batches`, `/authorize`, `/disburse`)                | `EducationFund.createFund`, `authorize(fundId, programId, semester, record, proof, wallet, amountHash)`, `cancel`                                              | Eligibility from Neo Feeder + agreed root: pass, or held (fictitious, data differs, not agreed, proof mismatch)                    |
| Disbursement             | Funder → bank             | `POST /batches/:id/disburse`                                                                            | Re-checked just before paying; bank `EducationFund.settle(fundId, semester, nimHash, receipt)` with a settled `PaymentLedger` receipt (one receipt per payout) | UKT to the campus, living allowance to the student                                                                                 |
| Confirm money received   | Student                   | `/mahasiswa/beasiswa` → **Confirm funds received**                                                      | `EducationFund.acknowledge(...)` (EIP-712): same amount → Received in full, different → Received short                                                         | -                                                                                                                                  |
| Scholarship applications | Student → campus → funder | `/mahasiswa/beasiswa` (apply), `/kampus/beasiswa` (**Verify active**), `/pemerintah/beasiswa` (approve) | On approval: same `authorize` as a batch row                                                                                                                   | Statement and optional file (≤ 2 MB) encrypted at the funder's service, not at the campus and not on-chain                         |

- `PaymentLedger` is append-only with two writers per receipt (bank and campus) and a fee type both must agree on (UKT,
  SPI/IPI, WISUDA, KKN, DENDA, LAINNYA). Nothing can be edited or deleted.
- **Guarantee:** a payment the bank received but the campus never booked, or later deleted from SIAKAD, stays visible as
  "Not booked by the campus"; double charges are flagged; a scholarship cannot be paid to a recipient who is not in an
  agreed report, and a short payment is visible to the funder once the student signs the amount received.

### 5. Documents and objections

| Feature                | Who          | Where                                                                                                  | On-chain                                                                                                 | Off-chain                                                                                                                                       |
| ---------------------- | ------------ | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Notarize documents     | Campus admin | `/kampus/dokumen` (archive upload), revision evidence on `/kampus/pelaporan`, SK on `/kampus/yudisium` | `DocumentRegistry.record(programId, sha256, kind, ref)`, `revoke(programId, sha256, reasonHash)`         | File (PDF/PNG/JPEG ≤ 5 MB) encrypted AES-256-GCM at the campus; download only for that program's staff (`/kampus/dokumen/[sha]`, 404 otherwise) |
| Verify a document      | Anyone       | verifier `/dokumen/`                                                                                   | `DocumentRegistry.recordsOf(hash)`                                                                       | File hashed in the browser, never uploaded                                                                                                      |
| File a grade objection | Student      | `/mahasiswa/nilai` (**File an objection**), `/mahasiswa/keberatan`                                     | `ObjectionRegistry.file(filing, v, r, s)`, EIP-712 signed by the student's wallet, relayed by the campus | Objection text and statement salt at the campus; on-chain only the subject (salted NIM) and a statement hash                                    |
| Answer and resolve     | Campus admin | `/kampus/keberatan`                                                                                    | `respond(id, responseHash)`, `resolve(id, outcomeHash)`                                                  | Response text at the campus                                                                                                                     |
| Objection monitoring   | Government   | `/pemerintah/status` (objections card)                                                                 | Reads `ObjectionRegistry` per program                                                                    | Counts only (open, overdue > 14 days, escalated, resolved), no content                                                                          |

- Document kinds: 1 revision evidence, 2 SK yudisium, 3 old diploma, 4 grade document, 5 other. Records are keyed by
  (program, hash), so one campus cannot block another; the verifier flags a file recorded by more than one program.
- `ref` binds evidence to its revision and an SK to its student's yudisium as `keccak256(context ‖ salt)` with a
  32-byte random salt kept at the campus, so an SK's ref cannot be matched to a NIM by hashing a cohort's NIMs.
- **Guarantee:** a file matches only if its exact bytes were recorded and not revoked. An objection signature works
  with any relayer, so a campus cannot silently drop it, and every status change is timestamped in `trail(id)`. Accepted
  objections are fixed through the normal reasoned revision path.

### 6. Identity / DID

| Feature             | Who        | Where                                                      | On-chain                                                                                                                          | Off-chain                                                                                                    |
| ------------------- | ---------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Bind NIK to DID     | Student    | `/mahasiswa/identitas` → `identity-relayer POST /bindings` | `EthereumDIDRegistry.setAttributeSigned(...)`: attribute `elise/nikHash` = `keccak256("ELISE/nik/v1", nik, salt)`, valid 10 years | Salt and NIK stay in the student's browser; relayer checks NIK + birth date with Dukcapil and stores neither |
| Revoke binding      | Student    | `/mahasiswa/identitas` → `POST /bindings/revoke`           | `revokeAttributeSigned` (validTo 0)                                                                                               | -                                                                                                            |
| Identity stats      | Government | `/pemerintah/identitas` → `GET /stats`                     | -                                                                                                                                 | Per-program counts, no NIK, name or wallet                                                                   |
| Wallet registration | Student    | Wallet card on student pages                               | -                                                                                                                                 | The wallet and one address per context, each registered with an EIP-191 signature by its own key             |

- DID method `did:ethr:<DID address>` (the student's DID-only address, see below); the registry is an ERC-1056 subset
  with EIP-712 meta-transactions bound to chain id and contract address.
- **Guarantee:** the relayer only pays gas and cannot create or alter a binding (the contract checks the student's
  signature). At most 5 failed Dukcapil checks per student per 24 h, so the relayer is not an NIK-guessing oracle.

**Privacy: separate addresses per context (unlinkability).** A student has one login and one wallet, but nothing
on-chain or in a shared link ties their diploma, KTM, scholarships, objections, refunds and DID to each other:

| Context     | Address used for                                                    | Per-student `bytes32` on-chain                                                     |
| ----------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `diploma`   | `DiplomaSBT` holder, `credentialSubject.id` of the VC               | YUDISIUM record's NIM hash (the graduation semester's, also in the VC)             |
| `card`      | `StudentCardRegistry` holder                                        | `subject` = NIM hash of the student's `@KTM` record, salted for KTMs only          |
| `fund`      | `EducationFund` recipient; signs `Acknowledge`                      | `nimHash` = NIM hash of the student's `@DANA` record, salted for scholarships only |
| `objection` | `ObjectionRegistry` student; signs `FileObjection`                  | `subject` = NIM hash salted for objections only                                    |
| `payment`   | `PaymentLedger` refund recipient; signs `ConfirmRefund`             | receipt hashes (salted by the bank's `ref`, no NIM hash)                           |
| `did`       | `did:ethr` identity of the NIK binding; signs `SetAttribute`/revoke | NIK commitment (own salt)                                                          |

- **Addresses.** The browser derives each context key from the wallet: `keccak256(seed ‖ "elise/ctx/v1/<context>/" ‖
programId)` reduced mod the curve order (`contextPrivateKey` in `@elise/hashing/contexts`). The seed is the demo
  wallet's own key, or for a Privy wallet `keccak256` of its signature over a fixed message (one extra signature per
  page; deterministic RFC 6979 signing gives the same seed on every device). Registering the wallet registers all six
  addresses at once, each proven by a signature of its own key over the account, the address and the time. The portal
  keeps only the addresses (`wallet_contexts`); campus, funders, bank gateway and identity relayer get the address of
  their context from it and never hold a student key. A form that signs for a context address signs with that
  context's key in the browser.
- **Identifiers.** The grade leaves of a semester share one salted NIM hash per student; it is what a diploma
  (`sources[].nimHash`) or a grade proof discloses. Every semester report also carries, per student, a reserved `@KTM`
  and a `@DANA` record (credits 0, letter `TERDAFTAR`) whose salt is `keccak256(abi.encode("ELISE/konteks/v1",
context, semesterSalt))`. `StudentCardRegistry` accepts only the `@KTM` record (`NotEnrolment` otherwise) and
  `EducationFund` only the `@DANA` record (`NotFundRecord`), so a card or a scholarship can't be put on the trail with
  a grade leaf. Objection subjects use the same derivation for `objection`. Diplomas and grade proofs never include
  the reserved records; they are excluded from transcripts, grade proofs and revision counts. Record counts people read (the report notice, the report history, the PDDikti queue) count grades and yudisium decisions only (`recordCount`, `reportedRecordCount`); the sealed on-chain `count` is every leaf, shown in the technical details.
- **What stays linkable.** One diploma links the student's own semesters (its sources), which is inherent to one
  transcript; a grade proof of semester S carries the same NIM hash as the diploma's source for S. One context links
  across its own uses (e.g. every scholarship goes to the same `fund` address). Accounts registered before this keep
  their one wallet in every context until the student registers again (the wallet card asks for it). See
  [threat-model/](threat-model/README.md).

### 7. Governance and transparency

| Feature             | Who                   | Where                                                                                                  | On-chain                                                                                                     | Off-chain                                                                 |
| ------------------- | --------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Council proposals   | Superadmin            | `/pemerintah/tata-kelola` → `governance POST /proposals` (+ approve, revoke-approval, execute, cancel) | `GovernanceCouncil.propose(target, data, descriptionHash)`, `approve`, `revokeApproval`, `execute`, `cancel` | Reason text (10–2000 chars) published at `GET /public/registry`           |
| Emergency pause     | Superadmin (guardian) | **Emergency pause** on `/pemerintah/tata-kelola` → `POST /pause`                                       | `AcademicAnchor.pause()` with the reason hash appended to calldata                                           | Pause reason text                                                         |
| Onboard a program   | Superadmin            | `/pemerintah/prodi`, `/pemerintah/prodi/periksa?kode=`                                                 | Template `registerProgram` → `AcademicAnchor.registerProgram(programId, campusKey)`                          | First admin account via a one-time set-password link; readiness checklist |
| Public transparency | Anyone                | `/transparansi` (no login)                                                                             | Read directly from chain events (`Proposed`/`Queued`/`Executed`/…, pauses, roles, `programIssuer`)           | Reason text re-hashed in the page: "reason matches the hash on chain"     |
| Campus notice       | Campus admin          | `/beranda`                                                                                             | Open proposals affecting the program (e.g. key rotation)                                                     | -                                                                         |

- Proposals come only from fixed templates (`@elise/chain` `TEMPLATES`): register program, rotate or suspend a campus
  key, grant/revoke BANK, grant/revoke FUNDER, KTM max validity (30–1460 days), unpause, pause until (1–60 days).
- Council config: one Kemdikti superadmin, 1 government approval, 0 campus approvals, timelock `COUNCIL_DELAY` (7 days
  in production / on Base Sepolia, 120 s in the local demo, maximum 90 days). The timelock floor `minDelay` is fixed at
  deployment (`COUNCIL_MIN_DELAY`, default 7 days; the local demo sets it to its 120 s timelock): `setDelay` can never
  go below it, so the council cannot shorten the objection window first. The Base Sepolia council was deployed before
  this floor existed and keeps its 7-day delay. It can grow into a multi-party council
  (e.g. ≥2 government + ≥1 campus) through its own proposals; the government threshold can never be 0.
- Guardian pause stops every write that depends on `AcademicAnchor`, ends by itself after `pauseWindow` (14 days) and
  has a per-guardian cooldown; only the council can unpause early.
- **Guarantee:** no change is silent. Every change is a public proposal with a reason hash and takes effect only after
  the timelock; the governance service cannot hide or alter a decision (status is read from chain), at most fail to
  publish the reason text, which then shows as "not published".

### 8. Anchoring to Base Sepolia

| Feature          | Who                 | Where                                                                       | On-chain                                                            | Off-chain                         |
| ---------------- | ------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------- |
| Periodic anchor  | Consortium operator | `services/anchoring-job` loop (every 300 s on Base Sepolia, 30 s locally)   | `AnchorRegistry.anchor(blockNumber, blockHash)` on the public chain | No database; state lives on-chain |
| On-demand anchor | Campus (automatic)  | `POST /anchor/request` after a diploma or KTM is issued, renewed or revoked | Same                                                                | Requests merged and spaced        |
| Anchor status    | Government, public  | `GET /status`; last anchor shown on `/transparansi` and in verifier results | `AnchorRegistry.latest()`                                           | -                                 |

- Idle blocks (heartbeats only) are skipped; anchors are never overwritten. The public council can only move
  `latestBlock` back (`correctLatest`) after a bad entry. Roughly 0.0000005 ETH per anchor.
- **Guarantee:** once a block hash is on Base Sepolia, the consortium operators cannot rewrite earlier state without it
  showing; `@elise/stateproof` proves the storage behind every proof type (diploma, KTM, grade report, payment / refund /
  fund disbursement, document records) against that hash (Besu QBFT header rules included).

### 9. Public verification and employer API

| Feature             | Who                       | Where                                                                                                                                                                                                    | Notes                                                                                                                                                                                                           |
| ------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public verifier     | Anyone (HR, BKN, funders) | verify.utdi.me: `/nilai/`, `/ijazah/`, `/ktm/`, `/kwitansi/`, `/dokumen/`; `/` accepts a pasted link                                                                                                     | Static app, runs fully in the browser; the package is in the URL fragment and never sent to a server; only RPC calls to the consortium and public chain                                                         |
| Explain this result | Employer                  | Button on every verifier result → ai-assistant `POST /public/verification/explain`                                                                                                                       | Optional; sends only the structured result, never names, NIM, grades, amounts or packages (see AI)                                                                                                              |
| Employer verify API | HR systems, CPNS portals  | hr-api.utdi.me `POST /v1/verify`, `POST /v1/verify/batch` (1–100); spec [verify-api.yaml](api/verify-api.yaml)                                                                                           | Same decision code as the verifier (`@elise/credentials`, `@elise/stateproof`); diplomas, grade proofs, KTM, kwitansi; no chain keys                                                                            |
| API key management  | Superadmin (others read)  | `/pemerintah/api` → `verify-api /admin/keys`                                                                                                                                                             | Key shown once, stored as SHA-256, revocable; 120 proofs/min per key (429 with `Retry-After`); request log without package contents; students' flags per key                                                    |
| Who checked my data | Student                   | `/mahasiswa/akses` (linked from home, diploma, KTM) → `verify-api POST /access/entries`, `…/:id/flag`                                                                                                    | Every employer API check of the student's diploma or KTM: organisation, optional `purpose`, time, credential, field names shown, result, holder proof (Confirmed / Not confirmed / Link only); **Flag** a check |
| Holder proof        | Checker + student         | Verifier **Confirm the holder** (diploma, KTM); portal **Prove you're the holder** on `/mahasiswa/ijazah`, `/mahasiswa/ktm`; `verify-api POST /v1/holder/challenge` + `holderProof` on `POST /v1/verify` | One-time EIP-712 request signed with the key of the credential's own address (diploma or card context); the verifier recovers the signer and requires the holder proven on-chain                                |

- English by default with an EN/ID toggle (`?lang=id`). Results use the status words below; contract names, hashes and
  block numbers appear only under technical details.
- **Every proof type has the same outcome model.** A result is green (**Genuine and valid**, **active**, **matches the
  verified report**, **valid receipt**, **recorded and valid**) only when the record is proven at the consortium block
  anchored on Base Sepolia. While the proof is unavailable, or the record was written after the last anchor, it reads
  **Verified — awaiting anchor** in amber. When the anchored block contradicts the consortium RPC (a hidden revocation,
  a rewritten history, a dropped record) the result fails: **Do not trust this result**. The employer API returns the
  same as `provisional`, `assurance` (`anchored` / `sealed` / `consortium`) and a `proof` object; `valid` still means
  "no check failed", so clients must also require `provisional: false`.
- **How this was checked**, under every result: the issuer signature against the key recorded on-chain (diploma, KTM),
  the Merkle proof (grade, diploma courses) or the fingerprint recomputed in the browser (receipt, file), the state
  proof at block N, the anchor on Base Sepolia (with a link to the anchor transaction), and the validator seals of
  that block.
- **Validator seals.** The verifier's `config.json` pins the consortium's QBFT validators with their institutions
  ([deployments/consortium/validators.json](deployments/consortium/validators.json): Kemdikti, LLDIKTI, PTN, PTS),
  never taken from the RPC. The browser recovers each commit seal of the proven block and requires ⌈2n/3⌉ distinct
  pinned signers (3 of 4). For a record written after the last anchor it proves the storage at the latest sealed block
  instead: the result stays amber but says **Verified — sealed by 3 of 4 consortium validators, awaiting public
  anchor**. On the anvil development chain there are no seals: "Seal check not applicable (development chain)".
- **Holder proof (who is presenting).** A link is a bearer token: whoever has it can show it. Under a diploma or KTM
  that verified, **Confirm the holder** creates a one-time request in the checker's browser: the verifier's origin, the
  credential (SBT token id / card id), the holder address the result proved on-chain (the student's `diploma` or
  `card` context address), a random 128-bit nonce, issue time and a 5-minute expiry. It is shown as a short code
  (`ELISE-HC1.…`) and a QR code that opens the student's page in the portal with the request filled in. The student
  sees in plain words who asks ("verify.utdi.me (website) asks you to prove you hold diploma #1") and for how long,
  then signs it as EIP-712 typed data (domain `ELISE holder proof`, version 1, the consortium chain id, and DiplomaSBT
  or StudentCardRegistry as `verifyingContract`) with that context's key, derived in the browser from the demo wallet
  or the Privy wallet's seed. The portal refuses, before signing, a request that has expired, is for a credential the
  student doesn't hold, or names another holder address. The answer (`ELISE-HR1.…`, nonce + signature) goes back as a
  code or QR; the verifier accepts it only for a nonce it issued in this tab (kept in `sessionStorage`), once, before
  expiry, and only when the recovered signer is the proven holder. "How this was checked" then reads **Holder
  confirmed: the person presenting controls the holder address**, or **Holder not confirmed** with the reason (another
  key, expired, already used, not a request made here). Without the step the result is unchanged and the list says
  **Holder not confirmed (link only)**. The verifier can scan the answer QR with the camera where the browser has
  `BarcodeDetector`; otherwise the code is pasted.
- **Employer holder proof.** `POST /v1/holder/challenge` (API key) verifies the package and returns the same request
  for the proven holder, with `verifier = api:<key organisation>` and an HMAC-SHA256 tag bound to the API key, so the
  service stores no nonces; `POST /v1/verify` with `holderProof: {challenge, signature}` checks the tag, the credential,
  expiry and the signer, refuses an answer already accepted (in memory until it expires), and returns
  `holder: {confirmed, code, reason, en}`.
- **Grade proofs stay bearer, on purpose.** A grade proof carries only the semester's salted NIM hash, no holder
  address. Binding it to the diploma address would put that address next to every grade proof and link the diploma
  context to grade sharing (and students without a diploma have no such address), undoing the wave 2A unlinkability.
  The verifier says so under every grade proof: "Grade proofs aren't tied to a holder: anyone with this link can show
  it"; verify-api returns `holder.code: notApplicable`. Receipts have no holder either (`holder: null`).
- The browser talks to the consortium through a read-only proxy (`<verifier>/rpc`) that serves only the verifier's own
  reads: `eth_call` to the ELISE contracts with the selectors the verifier uses, `eth_getProof` for the diploma, KTM,
  AcademicAnchor and DocumentRegistry contracts (and PaymentLedger / EducationFund only at the slots of a salted key the
  same client just read), block headers. No `eth_getLogs`, raw storage, balances or transaction lookups, so a wallet
  address alone reveals nothing through it ([deployments/public-proxy.md](deployments/public-proxy.md)).

**Privacy (who checked my data, UU PDP):**

- An employer API check of a diploma or KTM is logged per credential as `credentialRef` = HMAC-SHA256(server secret,
  credential id), with the key's organisation, endpoint, time, outcome, an optional `purpose` (≤ 120 characters,
  control characters stripped; missing → "Purpose not stated") and the **names** of the fields the shared link
  revealed. Never the package, the link, a name, a NIM or a field value. Unreadable packages and credentials that don't
  exist are not logged per credential.
- The portal asks only with the signed-in student's own diploma and KTM ids (read from the campus with that student's
  token, filtered by NIM again); another student's checks never come back.
- A flag (I did not apply there / Purpose doesn't match / Other + note ≤ 200 characters) is stored with the entry; the
  superadmin sees the count and the latest flag next to the key, with a short credential ref and never the student, and
  can revoke the key.
- Checks on the public verifier run in the checker's browser and leave no trace anywhere; so does a holder proof made
  there (the request and answer pass between the two people, the portal signs in the student's browser).
- A holder proof shares nothing new: the signed request holds the verifier's name, the credential id, the holder
  address the checker already proved, a nonce and two times. It writes nothing on-chain. Each entry of "Who checked my
  data" records whether the employer asked for one (`holderConfirmed`: confirmed, not confirmed, or null for link only).
- Entries are deleted after 365 days (`ACCESS_RETENTION_DAYS`); the HMAC secret is `ACCESS_LOG_SECRET` or a key file
  kept owner-only next to the database.

### 10. Reports, exports, CSV import, staff onboarding

| Feature                | Who                      | Where                                                                                                                                                | Notes                                                                                                                                                                                                                          |
| ---------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Report export          | Government, campus staff | **Download report** → `/pemerintah/ekspor/{audit-pembayaran,status-prodi,beasiswa}`, `/kampus/ekspor/{buku-pembayaran,keberatan}` `?format=csv\|pdf` | Same permissions and token as the page (404 otherwise). CSV: UTF-8 BOM, formula-injection safe, NIM stays masked on clean rows. PDF: A4 with title, filters, time, source, page numbers                                        |
| CSV grade import       | Campus admin             | `/kampus/nilai` (template at `/kampus/nilai/templat`) → `POST /grades/import/preview`, `POST /grades/import`                                         | Each row checked against SIAKAD (other program's NIM, letter vs score, duplicates, catalogue mismatch, formula prefixes); saved only if all rows are valid, in one transaction; changes in reported semesters become revisions |
| Staff accounts         | Campus admin             | `/kampus/pengguna`                                                                                                                                   | Create lecturer (read-only) or admin with a one-time `/atur-sandi#<token>` link (72 h); reset password; deactivate takes effect immediately                                                                                    |
| Program onboarding     | Superadmin               | `/pemerintah/prodi`                                                                                                                                  | Council proposal, then first admin account and a checklist (campus service reachable, key matches chain, admin set password)                                                                                                   |
| Home / Needs attention | Everyone                 | `/beranda`                                                                                                                                           | Per persona; students see pending refunds and scholarship confirmations, unpaid UKT, recent "Received short", KTM expiring in 30 days, answered objections                                                                     |
| Account and settings   | Everyone                 | `/akun`, `/pengaturan`                                                                                                                               | Change password, sign out everywhere; theme, text size, density, motion, language                                                                                                                                              |

### 11. Security scanning (Cyfind) and remediation

| Feature                 | Who        | Where                                                                                                                                     | Notes                                                                                                                                                                                              |
| ----------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ownership check         | Government | `/pemerintah/keamanan` → `scanner POST /verifikasi/init`, `/verifikasi/cek`                                                               | Only domains proven by DNS TXT or a `/.well-known` file can be scanned                                                                                                                             |
| Start a scan            | Government | `/pemerintah/keamanan` → `POST /scan`                                                                                                     | Modes: safe recon (passive) or active test (harmless proof-of-concept payloads). Executed by the external Cyfind engine (`SCAN_ENGINE_URL`); the scanner service is only the authorised front door |
| Scan detail             | Government | `/pemerintah/keamanan/[id]` (tabs: AI session, Findings, Assets, Graph, Intercept, Retest, Report); `/api/keamanan/[id]` polled every 6 s | Watch the engine's Main Agent work and message it (`/api/keamanan/[id]/broadcast`), e.g. to retest a fix                                                                                           |
| Remediation tracking    | Government | Findings tab → `/api/keamanan/[id]/temuan/[fid]/remediation`                                                                              | Status `open → in_progress → ready_for_retest → verified_fixed \| still_vulnerable`, owner, deadline (3/7/30/90 days by severity), notes, history                                                  |
| AI fix steps            | Government | **Generate steps** → `/api/keamanan/[id]/temuan/[fid]/remediation/draft` → scanner → ai-assistant `POST /remediation/draft`               | Labelled "AI draft — review before use"; template fallback per vulnerability family                                                                                                                |
| Retest                  | Government | `/api/keamanan/[id]/temuan/[fid]/retest`                                                                                                  | Only the engine's retest verdict (`fixed`, `reproduced`, `inconclusive`) can set `verified_fixed` / `still_vulnerable`; officers and AI cannot                                                     |
| Remediation plan export | Government | `/pemerintah/keamanan/[id]/ekspor?format=csv\|pdf`                                                                                        | -                                                                                                                                                                                                  |

- Nothing from scanning goes on-chain. The scanner service holds no keys.

## Blockchain

Two chains. The **consortium** (Hyperledger Besu QBFT, 4 validators: Kemdikti, LLDIKTI, PTN, PTS; anvil in local dev)
holds every main contract. The **public chain** (Base Sepolia, chain id 84532) holds only consortium block hashes and its
own council. After deploy the deployer renounces every role and the council is the only admin.

| Contract              | Chain      | Purpose                                                                            | Key functions                                                                                                                                                   | Who writes                                                                             |
| --------------------- | ---------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `GovernanceCouncil`   | both       | Admin of every contract; public proposals with reason hash and timelock            | `propose`, `approve`, `revokeApproval`, `execute`, `cancel`, `addMember`, `setThresholds`, `setDelay`                                                           | Council members (superadmin); `execute` by anyone after the delay                      |
| `AcademicAnchor`      | consortium | Dual attestation with commit-reveal; program registry, issuer keys, guardian pause | `commitRoot`, `attestRoot`, `reveal`, `status`, `history`, `roundProgress`, `verifyRecord`, `registerProgram`, `rotateIssuer`, `pause`, `unpause`, `pauseUntil` | Campus key (commit), `AUTHORITY` = PDDikti (attest), council, `GUARDIAN`               |
| `DiplomaSBT`          | consortium | ERC-5192 diploma backed by the agreed YUDISIUM record                              | `mint`, `revoke`, `credential`, `locked`                                                                                                                        | Active campus key of the program                                                       |
| `StudentCardRegistry` | consortium | Digital KTM: card hash, holder, validity, revocation                               | `issue`, `renew`, `revoke`, `card`, `state`, `setMaxValidity`                                                                                                   | Campus key; council (`maxValidity`)                                                    |
| `DocumentRegistry`    | consortium | SHA-256 notarization per (program, hash)                                           | `record`, `revoke`, `document`, `recordsOf`                                                                                                                     | Campus key                                                                             |
| `ObjectionRegistry`   | consortium | Student objections signed by the student wallet                                    | `file`, `respond`, `escalate`, `resolve`, `trail`, `objectionsOf`, `objectionsBy`                                                                               | Any relayer (student signature); campus key; PDDikti after escalation                  |
| `PaymentLedger`       | consortium | Append-only bank ↔ campus payment log and refunds                                  | `settle`, `book`, `recordRefund`, `confirmRefund`, `entry`, `refund`, `ledgerPage`                                                                              | `BANK` (settle, refund), campus key (book), student signature (confirm)                |
| `FeeSchedule`         | consortium | Official fees per program, year, fee type, golongan; versioned with reason hash    | `publish`, `current`, `latest`, `effectiveAt`, `history`, `tariffs`                                                                                             | Campus key                                                                             |
| `EducationFund`       | consortium | Scholarships (KIP Kuliah etc.) from authorization to the student's signed receipt  | `createFund`, `authorize`, `cancel`, `settle`, `acknowledge`, `disbursement`                                                                                    | `FUNDER` (create, authorize, cancel), `BANK` (settle), student signature (acknowledge) |
| `EthereumDIDRegistry` | consortium | ERC-1056 subset with EIP-712 meta-transactions; NIK commitment attribute           | `setAttributeSigned`, `revokeAttributeSigned`, `changeOwnerSigned`, `identityOwner`                                                                             | Identity relayer (student signature)                                                   |
| `AnchorRegistry`      | public     | Consortium block hashes, never overwritten                                         | `anchor`, `latest`, `correctLatest`                                                                                                                             | `ANCHORER` (anchoring-job); council (`correctLatest`)                                  |

`FeeTypes` is a shared library of fee-type codes (UKT 1 … LAINNYA 6). `FeeSchedule`, `ObjectionRegistry` and
`DocumentRegistry` have no admin of their own; their rights come from `AcademicAnchor` (campus key, `AUTHORITY`, pause).

### Trust model: verifying without trusting ELISE servers

The public verifier is a static page; the consortium RPC it reads is **not trusted**. What it trusts, and how:

| Step                       | Trusted input                                                    | Check made in the browser                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content of the shared link | Nothing                                                          | Signature recovered against the issuer key recorded on-chain (diploma, KTM); Merkle proof to the semester report root (grade, diploma courses); salted receipt hashes and SHA-256 recomputed locally (kwitansi, file)                                                                                                                                                                                                      |
| The consortium block       | The block hash `AnchorRegistry.latest()` returns on Base Sepolia | Header re-hashed locally (Ethereum or Besu QBFT rule), which pins `stateRoot`                                                                                                                                                                                                                                                                                                                                              |
| The record                 | That `stateRoot`                                                 | `eth_getProof` account + storage proofs walked locally; slots computed from the Solidity layout (`packages/stateproof/src/layout.ts`, pinned against `forge inspect`): `DiplomaSBT` credential, `StudentCardRegistry` card, `AcademicAnchor` histories / round flags / `alignedRoot` (status recomputed), `PaymentLedger` entry + refund, `EducationFund` disbursement + fund name, `DocumentRegistry` claimants + records |
| The block's validators     | The validator set pinned in the verifier's `config.json`         | QBFT commit seals recovered over the block hash; ⌈2n/3⌉ distinct pinned signers. On the anchored block: an extra check (a warning if short). After the last anchor: evidence for a newer record at the latest sealed block, never a green result                                                                                                                                                                           |
| Decision                   | -                                                                | `@elise/credentials` compares the proven record with the live answer: same → proven; older but consistent (written later) → awaiting anchor; contradiction (a write-once field differs, a revocation or record hidden, history rewritten) → fail                                                                                                                                                                           |

Residual trust: the pinned validator set must be kept current when validators rotate (today a new `config.json`); the
anchor's finality is Base Sepolia's (a testnet); a record written after the last anchor rests on ≥ 2/3 of the
validators until the next anchor; the anchored block is as fresh as the anchoring job makes it (300 s on Base Sepolia).
See [threat-model/README.md](threat-model/README.md).

### Base Sepolia deployment

From [deployments/base-sepolia.json](deployments/base-sepolia.json) (deployed 2026-11-21, Sourcify `exact_match`):

| Item                                 | Address                                      |
| ------------------------------------ | -------------------------------------------- |
| `AnchorRegistry`                     | `0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1` |
| `GovernanceCouncil` (public council) | `0x2bA3B425b8C7511d8a0e610f7BC93489D553afDD` |
| Superadmin (council member)          | `0xFdc9aab6aaC5C8ec37E617eEf3d48fE9cb0D1DFd` |
| Anchorer                             | `0x5f480653994f40023760Ca09F1ECF19adDa49DB6` |

Council: 1 government approval, 0 campus, delay 604800 s (7 days). RPC `https://sepolia.base.org`.

## AI

One service (`services/ai-assistant`), one guard (`packages/ai-guard`). **AI advises; people and code decide.** The AI
has no tools, holds no keys, never writes to the chain and cannot change any status, score or disbursement. With the
provider off, every other feature works and AI features show "AI not configured" (Ask the data still works by picking a
query from the list).

| Feature                | User                    | Endpoint                                                             | Input                                                                                                                                        | Output                                                                                                                                | Guardrails                                                                                                                                                                                                       |
| ---------------------- | ----------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Document checker       | Campus admin            | `POST /documents/check` (yudisium and revision forms)                | Text layer of the SK / revision evidence PDF with 16-digit numbers replaced by `[NIK]`; images only if `AI_DOCUMENT_IMAGES=1`                | JSON copy of the document; **code** compares it with the data to record → match / mismatch (fields) / unreadable                      | Model never sees the data to record; injection text flagged "suspicious content"; values not in the text flagged "AI copy"; admin may still record, mismatch visible to government                               |
| Student assistant      | Student                 | `POST /assistant` (`/mahasiswa/asisten`)                             | Question + the student's own records (read with their token) + curated rules R1–R8                                                           | Answer citing fact/rule codes; drafts of objections or complaints (LLDIKTI, Ombudsman, Puslapdik)                                     | Names, NIM, wallet, email and links pseudonymised; other NIMs and "change my status" refused without the model; numbers must exist in the facts; no action claims                                                |
| Ask the data           | Government              | `POST /tanya` (`/pemerintah/tanya`)                                  | Question + per-program dataset without NIM, names or files                                                                                   | One query from a fixed catalogue + filters → code-built table → 2–3 sentence summary                                                  | No SQL or free queries; every number in the summary must be in the table; template summary on failure                                                                                                            |
| Governance explanation | Public (via superadmin) | `POST /governance/explain`, stored once in `governance`              | Decoded calldata only (contract, function, template, arguments, institution names); the proposer's reason is **never** sent (400 if present) | 1–4 sentences, labelled "Automatic explanation (AI). The proposal data remains the main reference." on Governance and `/transparansi` | Bound to `callHash = keccak256(target ‖ data)`; must name the template effect and affected institutions; no addresses or guessed motives; non-template calldata → template, no model call                        |
| Explain this result    | Employer (HR)           | `POST /public/verification/explain` (no token, verifier origin only) | Structured result only: proof kind, outcome, check ids and status, dates, issuer name                                                        | 3–5 sentences in EN or ID with advice for HR                                                                                          | Tone computed by code; failed results must read negative; 8 KB body; 10 per IP and 200 total per 10 min; bilingual template fallback                                                                             |
| Remediation draft      | Government              | `POST /remediation/draft` (via `scanner`)                            | One scanner finding: class, severity, summary, HTTP evidence, optional report and tech hints                                                 | Title, risk, 3–8 steps with code examples, how to verify, references; priority and deadline from code                                 | Secrets masked (`maskSecrets`), evidence truncated to 6,000 chars and fenced; no attack tools or payloads, no "already fixed" claims, hosts must appear in the finding, reference allow-list; cached per finding |

### Guard pipeline

Every call goes through `guardedCall` in `packages/ai-guard`:

1. **Pseudonymise:** names, NIM, wallets, emails → stable markers (`[NAMA_1]`, `[NIM_1]`, …), links → `[TAUTAN_n]`, NIK
   always `[NIK]` and never restored; secrets in scanner evidence masked.
2. **Untrusted fences:** every outside text (documents, questions, evidence) wrapped as data with a random id that
   cannot be closed from inside; `UNTRUSTED_RULE` in every system prompt.
3. **Model:** per-user, per-feature rate limit (30 calls / 10 min by default) and a 90 s timeout.
4. **Validators:** schema check, then feature checks: numbers only from given facts (Indonesian and English readings),
   allow-listed links, known markers only, no raw NIK/NIM/wallet/email, no claims of having acted, requested language,
   sentence counts.
5. **Template fallback:** any failure returns a fixed template or "not available". Only hashes of prompt and answer are
   written to the audit log (`ai-audit.db`), never content.

### Provider config

`ELISE_AI_PROVIDER` = `off` (default) · `claude-cli` (local testing) · `anthropic` (`ANTHROPIC_API_KEY`, default model
`claude-opus-5-5`) · `featherless` (`FEATHERLESS_API_KEY`, OpenAI-compatible API at `api.featherless.ai`, text only,
default model `Qwen/Qwen2.5-72B-Instruct`). `ELISE_AI_MODEL` overrides the model. A misconfigured provider falls back to
`off` with a reason, so the portal keeps working. The adversarial suite runs with `pnpm ai:eval` (real model calls,
outside `pnpm verify`).

The Cyfind scanning engine behind `services/scanner` runs its own agent with security tools; it is external to ELISE
and its results only change remediation status through retests, never through ELISE's AI layer.

## Status vocabulary

One glossary for portal, verifier and launcher, defined in `packages/credentials/src/labels.ts` (see
[istilah.md](istilah.md)). English labels are the default UI; contract codes appear only in technical details.

| Area                     | Label (EN)                                                                                                                          | Contract / code                                                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Semester report          | **Awaiting review** · **Verified** · **Data differs**                                                                               | `AcademicAnchor.Status` `PENDING` · `ALIGNED` · `DISCREPANCY`                                                                        |
| Public verification      | **Genuine and valid** · **Verified — awaiting anchor** (· sealed by 3 of 4 consortium validators) · **Do not trust this result**    | `outcome` `valid` / `provisional` / `invalid`; verify-api `assurance` `anchored` / `sealed` / `consortium`                           |
| Scholarship disbursement | Not approved · Approved · Paid by the bank, awaiting confirmation · **Received in full** · **Received short** · Cancelled · Overdue | `EducationFund.State` `NONE` · `AUTHORIZED` · `SETTLED` · `ACKNOWLEDGED` · `DISPUTED` · `CANCELLED`; Overdue computed by the service |
| Refund                   | No refund · Awaiting confirmation · Received in full · Received short (badges prefixed "Refund")                                    | `PaymentLedger.RefundState` `NONE` · `REFUND_RECORDED` · `REFUND_CONFIRMED` · `REFUND_DISPUTED`                                      |
| Payment book / audit     | Recorded by bank and campus · Not booked by the campus · No bank confirmation · Deleted from the campus book · Double charge        | `bankAt` / `campusAt` on `PaymentLedger`; `BAYAR_GANDA` flag from the bank                                                           |
| Scholarship application  | Submitted · Verified by the campus · Approved · Rejected                                                                            | `kip-service` `DIAJUKAN` · `DIVERIFIKASI_KAMPUS` · `DISETUJUI` · `DITOLAK`                                                           |
| KTM                      | Active · Expired · Revoked · Replaced · Not recorded                                                                                | `StudentCardRegistry.State` `ACTIVE` · `EXPIRED` · `REVOKED` · `REPLACED` · `NONE`                                                   |
| Objection                | Filed · Answered · Escalated to PDDikti · Resolved (Accepted / Rejected) · Overdue                                                  | `ObjectionRegistry` `FILED` · `RESPONDED` · `ESCALATED` · `RESOLVED`                                                                 |
| CSV import row           | New · Changed · Unchanged · Rejected                                                                                                | portal only                                                                                                                          |
| KTM photo                | Awaiting approval · Approved · Rejected · Replaced                                                                                  | portal only                                                                                                                          |
| Staff account            | Active · Awaiting password · Deactivated                                                                                            | portal only                                                                                                                          |
| Security finding         | open · in progress · ready for retest · verified fixed · still vulnerable                                                           | `services/scanner` remediation status                                                                                                |

## Architecture diagrams

Interactive HTML diagrams in [architecture/](architecture/):

- [Overview](architecture/overview/elise-overview.html): personas, services, chains, mocks, AI and scanner
- [Frontend](architecture/frontend/elise-frontend.html): portal routes and the verifier
- [Backend](architecture/backend/elise-backend.html): services, keys and who calls whom
- [Contracts](architecture/contracts/elise-contracts.html): contracts, roles and cross-contract reads
- [Chain flow](architecture/chain-flow/elise-chain-flow.html): semester report commit-reveal (Verified / Data differs) through diploma SBT, KTM and documents
- [Anchoring flow](architecture/anchoring-flow/elise-anchoring-flow.html): Besu QBFT block hashes to `AnchorRegistry` on Base Sepolia, then the state proof in the public verifier
- [Governance and payment flow](architecture/governance-payment-flow/elise-governance-payment-flow.html): timelocked council proposals, guardian pause, bank settles and campus books, kwitansi check
- [AI flow](architecture/ai-flow/elise-ai-flow.html): callers, `ai-assistant`, the `ai-guard` pipeline, Featherless, and scanner → Cyfind with remediation drafts

## Simulated / not yet real

| Item                      | Today                                                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SIAKAD                    | `mocks/siakad` (campus academic database)                                                                                                                                                          |
| Neo Feeder (PDDikti)      | `mocks/neo-feeder` web service                                                                                                                                                                     |
| Partner bank core banking | `mocks/bank` (virtual accounts, payouts, refunds); `bank-gateway` is real code with its own key                                                                                                    |
| Dukcapil                  | `mocks/dukcapil` (match / no match); demo NIK `9901015403050002`, birth date 14-03-2005                                                                                                            |
| Student wallets           | Browser demo wallet by default (key in `localStorage`, labelled "demo wallet"); Privy embedded wallets supported only when `PRIVY_APP_ID` is set (skipped in the demo); INA Digital not integrated |
| Accounts and data         | Demo accounts with a shared password in demo mode; all people, grades and amounts are simulated; dev keys are public anvil accounts                                                                |
| Governance                | One Kemdikti superadmin holds the council and the guardian role; the multi-party council is supported by the contract but not configured                                                           |
| Objections                | Escalation to and resolution by PDDikti exists in the contract but not in the portal                                                                                                               |
| Wallet ↔ NIM link         | Checked off-chain (portal account, DID binding); `holder` of diplomas and KTM comes from the registered wallet                                                                                     |
| Other funders             | Only Puslapdik and Pemprov have portal officers; other funder instances run as services                                                                                                            |
| Anchoring                 | One public chain (Base Sepolia); no Ethereum L1 / OpenTimestamps anchor and no alert when anchoring is late                                                                                        |
| Scanner engine            | Cyfind is external (`SCAN_ENGINE_URL`); without it the security pages show "not set up"                                                                                                            |
| AI                        | Off unless `ELISE_AI_PROVIDER` is set                                                                                                                                                              |
