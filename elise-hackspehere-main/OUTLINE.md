# ELISE: Pitch Outline

Content per slide for the presentation. The slide text is in English (same as the proposal and the app UI); _Catatan_ is
a short note for the presenter. Text in `[square brackets]` is to be filled in from your own research or team data.

Main storyline: **personal data stays with its owner; what gets shared is only a proof.** Higher education is the first
use case.

---

## 1. Title

- **ELISE**: privacy-preserving trust layer for academic data
- Tagline: _"Prove it without exposing it."_
- Hacksphere 2026 · Web3 Innovation · [team name]

## 2. Problem

Public-sector and education data in Indonesia has three problems at once: it **leaks**, the systems holding it are
**fragile**, and the public **can't see** what happens to it.

**1. Personal data keeps leaking, because it is copied and centralised.**

- The same data is copied into many central databases (SIAKAD → PDDikti → employers → scholarship providers;
  Dukcapil → BPJS → KPU). Each copy is another place to steal it from.
- Alleged leaks in the hundreds of millions: BPJS Kesehatan **279 million** records (2021), KPU **204 million** voter
  records and Dukcapil **337 million** records (both claimed in 2023; the agencies disputed parts of the claims).
- Education is no exception: in early 2026, sensitive data of students from several universities was shown being sold
  on the dark web; experts called student data a "ticking time bomb" for online-loan fraud and identity theft.
- Verification makes it worse: to prove one fact, people **send the whole document** (diploma, transcript, ID card).

**2. The systems are fragile: one breach or one insider changes everything.**

- June 2024: ransomware locked the **Temporary National Data Centre (PDNS 2)**. **239 of 282** government tenants were
  hit, public services went down for days, and the backup device was encrypted too; locked data could not be
  recovered.
- December 2025: a University of Halu Oleo (UHO) graduate's name was **replaced with someone else's in PDDikti**, so
  their diploma no longer showed up. The campus found admin accounts it didn't recognise; the ministry called it a
  system error. Either way, **nobody could prove who changed what, or when.**
- Central databases have a single point of failure and a single set of admin keys. A record can be changed after the
  fact with no independent proof of what was there before.

**3. No transparency: the public, and even the data owner, can't check.**

- BPK found **Rp2.7 billion** of KIP Kuliah aid paid to **320 students who had already died**. A Rp15.64 trillion
  programme (2026) for over a million students has no way for the public to check where the money went.
- Campus reports to PDDikti, aid disbursements and payments live in databases only their operator can see; there is
  no public record that a report was changed or a payment was never booked.
- Data owners **don't know who has seen their data**, when, or why.

_Catatan:_ open with PDNS 2, because everyone remembers it, then the UHO case, because it shows the problem isn't only
hackers: even the owner can't prove their own record was changed. Close with the KIP Kuliah finding to make the
transparency point. Present the large leak numbers as alleged; the agencies disputed some of them. Sources: CNN
Indonesia and Bisnis.com (PDNS, BPJS, KPU, Dukcapil), detikSulsel (UHO, Dec 2025), IPB and RRI (student data, early
2026), Pojoksatu (BPK finding on KIP Kuliah).

How ELISE answers each one (bridge to slide 4):

| Problem         | ELISE's answer                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| Leaks           | Data stays at its source; only hashes go on-chain; the owner reveals one field, not the whole document                |
| Fragile systems | No single database to lock or rewrite: two parties attest independently, the history is anchored to a public chain    |
| No transparency | Mismatches are public and can't be hidden; payments are written by two parties; "Who checked my data" for every owner |

## 3. Why now / why it matters

- Personal data protection is now law (UU PDP, used here as conceptual grounding): consent, purpose limitation,
  minimisation, and the data owner's right to know and to withdraw consent.
- Academic data is sensitive and lifelong: a diploma is checked for decades.
- Existing approaches choose between **trust** (a central database) and **privacy** (don't share at all). ELISE offers
  both.

## 4. Solution in one sentence

> ELISE keeps academic data at its source, puts only cryptographic proofs on a blockchain, and lets students share
> exactly the facts they choose, with a record of who checked.

Four privacy principles (each with its feature):

| Principle                             | How ELISE delivers it                                                                        |
| ------------------------------------- | -------------------------------------------------------------------------------------------- |
| **Minimisation**                      | Only hashes and Merkle roots go on-chain; grades and identity stay in SIAKAD                 |
| **Holder control**                    | Students hold their diploma and KTM and choose which fields to reveal (selective disclosure) |
| **Transparency to the owner**         | "Who checked my data": every employer check is visible to the student and can be reported    |
| **Integrity without a central party** | Dual attestation by campus + PDDikti, anchored to a public chain                             |

## 4b. Key values

Seven values, each one answering a problem from slide 2 and each backed by something that runs today.

| #   | Value                               | What it means                                                                                                                                     | How ELISE delivers it (live)                                                                                                                                                                                                                                                                                                        | Answers                          |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| 1   | **Private by design**               | Personal data never leaves its source; only proofs travel                                                                                         | Salted hashes and Merkle roots only; selective disclosure; NIK only as a commitment; unlinkable addresses per context                                                                                                                                                                                                               | Leaks                            |
| 2   | **The owner is in control**         | The data owner decides what to reveal, to whom, and sees every check                                                                              | Holder picks fields; holder proof (signed challenge); "Who checked my data" with flag; signed objections                                                                                                                                                                                                                            | Leaks, no transparency           |
| 3   | **Tamper-evident**                  | No record can be changed or hidden without it showing                                                                                             | Commit-reveal dual attestation; append-only history with reason hashes; two-writer payment ledger; public anchor                                                                                                                                                                                                                    | Fragile systems                  |
| 4   | **No single point of failure**      | No one database to lock, and no one admin who can rewrite it                                                                                      | 4 validators across government and campuses (3 of 4 to seal a block); history pinned to Base; data stays spread at its sources                                                                                                                                                                                                      | Fragile systems                  |
| 5   | **Transparent by default**          | The public can check what institutions report and decide                                                                                          | Data differs is public; unbooked payments stay visible; governance proposals with timelock on `/transparansi`                                                                                                                                                                                                                       | No transparency                  |
| 6   | **Verify in seconds, trust no one** | Anyone checks a credential instantly, without calling the campus or trusting our servers                                                          | Browser verifier: re-hashes the anchored block, walks the state proof, checks validator signatures                                                                                                                                                                                                                                  | All three                        |
| 7   | **AI that helps, never decides**    | AI makes the data and the checks understandable to everyone, and keeps the system secure, without ever seeing raw identities or taking a decision | Student assistant, ask-the-data, document checker, plain-language explanations of verification results and governance proposals, AI security scanning with remediation drafts (Cyfind); guard: pseudonymisation → untrusted-input fencing → output validators → template fallback; no tools, no keys, only hashes of prompts logged | Fragile systems, no transparency |

Plus one value that makes it last:

- **One engine, every sector:** the same primitives serve ports, factories, companies, hospitals and government
  (slide 14). A new sector is configuration, not a rebuild.

**Value for each party:**

| Party                                  | What they get                                                                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Data owners** (students, citizens)   | Share one fact instead of the whole document; see who checked; prove ownership; object with a signature; an AI assistant that answers in plain language |
| **Institutions** (campuses, hospitals) | Proof that what they reported was received unchanged; fewer verification letters; no crypto to buy                                                      |
| **Government / regulators**            | Reports that can't be quietly altered; aid and payments traceable to a signed receipt; public decisions; ask-the-data and AI-explained proposals        |
| **Checkers** (employers, funders)      | Instant, free verification with a clear result; no fake diplomas, no phone calls to the campus                                                          |
| **The public**                         | A transparency page anyone can read; misuse is detected in the open, not hidden                                                                         |

Landing-page copy (short):

| Value                      | EN                                                                    | ID                                                                                        |
| -------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Private by design          | Your data stays at its source. Only the proof travels.                | Data Anda tetap di sumbernya. Yang dibagikan hanya buktinya.                              |
| Owner in control           | You choose what to reveal, and see who checked.                       | Anda memilih apa yang dibuka, dan melihat siapa yang mengecek.                            |
| Tamper-evident             | Nothing changes or disappears without a trace.                        | Tidak ada yang berubah atau hilang tanpa jejak.                                           |
| No single point of failure | Four institutions keep the record. No one rewrites it alone.          | Empat lembaga menjaga catatan. Tidak ada yang bisa mengubahnya sendirian.                 |
| Transparent by default     | What institutions report and decide is open to check.                 | Apa yang dilaporkan dan diputuskan lembaga terbuka untuk dicek.                           |
| Verify, trust no one       | Check any credential in seconds, right in your browser.               | Cek kredensial apa pun dalam hitungan detik, langsung di browser.                         |
| AI that helps              | AI explains and guards. It never decides, and never sees who you are. | AI menjelaskan dan menjaga. AI tidak pernah memutuskan, dan tidak pernah tahu siapa Anda. |

_Catatan:_ don't read all six. Name the three that answer slide 2 directly (private by design, tamper-evident,
transparent by default) plus AI that helps, never decides, then point to the "value for each party" table to show who benefits.

## 5. How it works (the main flow)

1. **Campus** computes the semester Merkle root from SIAKAD → _commit_ on-chain (sealed).
2. **PDDikti** independently computes the root from Neo Feeder → _commit_ (sealed).
3. Both _reveal_ → identical = **Verified**, different = **Data differs** (visible, cannot be hidden).
4. Diplomas can only be issued for graduates whose records are in the **Verified** root (SBT + verifiable credential).
5. Consortium block hashes are **anchored to Base Sepolia**: history can't be rewritten without being detected.
6. Students share a link/QR → verification **runs in the checker's browser** against the chain.

_Visual:_ [docs/architecture/chain-flow](docs/architecture/chain-flow/elise-chain-flow.html) and
[anchoring-flow](docs/architecture/anchoring-flow/elise-anchoring-flow.html) diagrams.

## 6. Blockchain mechanism (why it's sound)

- **Commit-reveal**: each side seals its root before seeing the other's; once either side reveals, the round is closed
  to new seals, so neither can copy the other. A mismatch can't be concealed.
- **Salted Merkle leaves** (32-byte salts, double-hashed leaves): on-chain hashes can't be reversed into NIM or grades.
- **SBT diploma (ERC-5192)**: non-transferable; minted only with a Merkle proof of the graduation record against a
  Verified root, by the key the chain lists for that programme.
- **State proof + anchoring**: for diplomas and KTM the verifier doesn't trust ELISE's server. It checks `eth_getProof`
  against a consortium block hash anchored on a public chain; until the next anchor it says "Verified — awaiting
  anchor".
- **Governance**: `GovernanceCouncil` with a timelock that can't go below its minimum; every change is a public proposal
  with a reason hash; the guardian can only pause temporarily; one key can't hold both sides of an attestation.
- Two chains: a **Besu QBFT consortium** (4 validators: Kemdikti, LLDIKTI, PTN, PTS) for the main data, and **Base
  Sepolia** as a public witness. 218 contract tests.

What "Verified" means, precisely: the campus report equals what PDDikti receives through Neo Feeder, computed
independently by both. It proves the report wasn't changed or hidden, not that every grade is academically correct.

_Catatan:_ say the limits openly, then point to the roadmap (slide 14):

- Governance today is one Kemdikti superadmin: misuse is **detected** (public proposals, 7-day timelock,
  `/transparansi`), not prevented. The contract already supports a multi-party council.
- The 4 validators run on one server in the demo.
- Wave 2: one wallet per context (diploma, KIP and objections can't be linked), state proofs for grade proofs, receipts
  and documents, holder binding (the holder signs the verifier's challenge), and QBFT seal checks in the browser.

## 7. Privacy features (the core of the demo)

- **Selective disclosure**: a diploma shows a GPA without the transcript; a KTM is "active" without exposing the NIM
  and email.
- **Who checked my data**: organisation, purpose, time, and which fields were opened; reportable to Kemdikti, who can
  revoke the employer's API key.
- **Public verification leaves no trace**: checks at verify.utdi.me run entirely in the browser.
- **NIK is never stored on-chain**: only a commitment on the DID (`EthereumDIDRegistry`).
- **Encrypted files**: documents stay off-chain (AES-256-GCM); the chain holds only their SHA-256.

## 8. Beyond grades: other trust modules

- **Digital KTM**: printable student card, verifiable, can be revoked.
- **Payments and kwitansi**: bank and campus both record each payment; a payment that was never booked can't be hidden.
- **Scholarships (KIP Kuliah etc.)**: from authorisation to the student's signed acknowledgement of receipt.
- **Documents and grade objections**: SK yudisium notarised; student objections signed by their wallet.
- **Public transparency page** (`/transparansi`).

## 9. Responsible AI

- AI **advises; it never decides**: no tools, no keys, never writes to the chain.
- Features: document checker, student assistant, ask-the-data, verification explanation, governance proposal
  explanation, security remediation drafts.
- Guard: pseudonymisation (names, NIM and NIK replaced with markers) → untrusted-input fencing → output validators →
  template fallback. Only hashes of prompts and answers are logged.
- Model: Featherless (`Qwen2.5-72B-Instruct`).

## 10. Security

- AI-driven pentesting with Cyfind: scan → findings → AI remediation steps → retest.
- A status can only become "fixed" after a successful retest (no manual override).
- CI/CD: lint, typecheck, unit tests, contract tests and e2e on every push.

## 11. Live demo

- Portal: https://elise.utdi.me
- Public verifier: https://verify.utdi.me
- Employer API: https://hr-api.utdi.me (OpenAPI)
- Anchors on BaseScan:
  [AnchorRegistry 0x93b2…C7d1](https://sepolia.basescan.org/address/0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1)

Suggested demo order (±3 minutes):

1. Campus reports the semester → PDDikti attests → **Verified**.
2. A grade revision after reporting → **Data differs** appears.
3. Siti shares her diploma, revealing only selected fields → verify.utdi.me → valid, checked against Base Sepolia.
4. Siti opens **Who checked my data** → sees the employer check and its purpose.
5. Dimas's KTM is active; Bagus's KTM has been revoked → the verifier shows it as revoked.

## 12. Architecture

- Overview: [docs/architecture/overview](docs/architecture/overview/elise-overview.html)
- Stack: Solidity (Foundry) · Besu QBFT · Base Sepolia · Next.js 16 · Node services · Vite verifier · SQLite
- Separate keys per institution; the portal holds no chain keys.

## 13. Impact and target

**ELISE is a horizontal privacy-data platform, not an education product.** The core is a reusable set of privacy
primitives — data stays at the source, only proofs go on-chain, the owner controls disclosure and sees every access.
Education is the **beachhead** (clear pain, one regulator), not the ceiling.

- **Beachhead — education:** [number of PTN/PTS, number of students: source PDDikti]. Faster diploma verification for
  employers, auditable PDDikti reports, students who own their data.
- **The same engine serves any sector that handles sensitive personal data**, because the building blocks never change:

| Primitive                   | Education (today)      | Health                    | Employment / social       | Finance / gov           |
| --------------------------- | ---------------------- | ------------------------- | ------------------------- | ----------------------- |
| Data at source + proof only | grades in SIAKAD       | records at the hospital   | payroll at the employer   | KYC at the bank         |
| Dual attestation            | campus ↔ PDDikti       | hospital ↔ BPJS Kesehatan | employer ↔ BPJS TK        | bank ↔ regulator        |
| Selective disclosure        | GPA without transcript | "fit" without diagnosis   | "employed" without salary | "KYC-passed" without ID |
| Access log                  | who checked my diploma | who read my records       | who saw my payslip        | who ran my KYC          |

## 13b. Market

- [TAM: sensitive-data verification across education, logistics, manufacturing, companies, health, government and
finance — your sizing].
- Wedge → expand: land education, then reuse the same platform per sector; each new sector is configuration, not a
  rebuild.

## 14. Our future: one engine, every sector that shares sensitive data

**Done today (live):** dual attestation, selective disclosure, per-context unlinkable identities, holder binding, the
"Who checked my data" access log, state proofs for every proof type + QBFT seal checks, anchoring to Base Sepolia,
advisory AI, and AI-driven security scanning (Cyfind). This is the base we build on.

**Nothing in the core is about grades.** Ports, factories, companies, hospitals and ministries ask the same three
questions a campus does: _did both parties record the same thing?_, _can I prove one fact without handing over the
file?_, and _who has looked at my data?_ Each ELISE building block already answers one of them in a general form:

| ELISE today                               | General form, usable in any sector                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| Dual attestation (campus ↔ PDDikti)       | Two parties seal the same dataset independently; a mismatch is public and can't be hidden |
| Two-writer payment ledger (bank ↔ campus) | An append-only log both sides write; a record one side drops or alters stays visible      |
| Diploma / KTM + selective disclosure      | Any certificate, licence or permit; reveal one field, or only a yes/no                    |
| "Who checked my data"                     | An access log for any data owner: person, company or agency                               |
| Document notarisation (SHA-256 only)      | Any report, certificate or decree, provable without uploading it                          |
| Anchoring + state proofs                  | Anyone can verify without trusting the operator, including us                             |
| Guarded advisory AI                       | The same guard for any sensitive dataset: AI explains, never decides                      |

**Where the same engine goes next:**

| Sector                | Parties that must agree (dual attestation)        | What the owner can prove (selective disclosure)                                | What can't be hidden (two-writer ledger)              |
| --------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------- |
| **Ports & logistics** | terminal ↔ shipping line ↔ trucking company       | seafarer / driver is certified, without exposing their identity file           | container handovers, transhipment events, port fees   |
| **Manufacturing**     | factory ↔ certifier / auditor; supplier ↔ buyer   | batch passes QC, product is halal / SNI certified, operator holds a K3 licence | supplier deliveries, batch test results               |
| **Companies**         | employer ↔ BPJS Ketenagakerjaan; buyer ↔ supplier | "employed since 2022" without salary; vendor is tax-compliant                  | invoices and payments, which can't be quietly deleted |
| **Medical**           | hospital ↔ BPJS Kesehatan (claims)                | fit to work without the diagnosis; a doctor's STR is active                    | drug batch custody from factory to pharmacy           |
| **Government**        | regional office ↔ ministry; agency ↔ auditor      | a business licence (NIB) is valid; household is eligible for aid               | social-aid disbursement, procurement payments         |
| **Finance**           | bank ↔ regulator                                  | "KYC passed, over 17" without the ID card                                      | settlement records between institutions               |

**AI agents become checkers too.** HR screening, procurement and claims will increasingly be run by AI agents. ELISE
can give each agent its own identity and a scoped, expiring permission, and log every agent access in "Who checked my
data", so the owner sees an agent's check the same way they see a person's. This is the direction Terminal 3 is
taking with agent identity.

We grow on **two tracks at once**: deepen the platform, and expand across sectors, because the engine is shared.

- **Track A: turn ELISE into a sector-agnostic core.**
  - **Sector packs:** a new sector is configuration (record schema / leaf encoding, the two attesting parties,
    credential templates), not a rebuild. "Programme" becomes _issuer_, PDDikti becomes the _counter-attester_.
  - **Consent-based access:** the owner grants a checker specific fields until a set date, revocable any time.
  - **Predicate proofs:** prove "GPA ≥ 3.00", "income ≤ threshold", "fit to work" without revealing the value.
  - **Agent identity:** scoped credentials for AI agents that check data, logged like any other checker.
  - **Interoperability:** W3C Verifiable Credentials, so Indonesian credentials and product passports can be checked
    abroad (EU EBSI / Digital Product Passport for exporters).
  - **Multi-party governance council** and validators run by independent institutions in each sector, not one server.
  - **ELISE Chain: develop our own Besu network, not a new L1.** No new consensus and no token (gas stays free).
    - **KYB-gated participation:** every validator and writer passes know-your-business checks, recorded in a registry
      the council governs; a Besu permissioning plugin rejects nodes and accounts without that credential (Besu
      removed onchain permissioning in 25.6, so the plugin is the supported route).
    - **zk-KYC for people:** Dukcapil / INA Digital issue a credential ("Indonesian citizen, 17+, valid NIK"); the
      person proves it with zero knowledge and the chain keeps only a nullifier, so one person gets one account (no
      duplicate claimants for social aid or insurance) and no ID data ever touches the chain.
    - **TEE "private diff" for dual attestation:** today matching roots only say _same_ or _different_. Inside a
      trusted execution environment, both parties' datasets are compared and only the hashes of the records that differ
      come out, so neither side sees the other's data. The enclave's code hash is recorded on-chain (remote
      attestation). TEE is used for confidentiality only; integrity still comes from the chain, so a broken enclave
      could leak data but could never rewrite history.
    - **One network per sector, one shared anchor:** each sector runs its own validators (e.g. port operator, harbour
      authority, shipping lines) and all of them anchor to the same public chain.
  - Mainnet L2 + OpenTimestamps anchor; embedded wallets (INA Digital / Privy); continuous security scanning in CI.
- **Track B: expand sector by sector (education is only #1).**
  - **Now:** education. Real Neo Feeder (PDDikti) + Dukcapil, a PTN + PTS pilot [names], first employer/HR partners.
  - **Next:** one non-education pilot, picked by how close it is to dual attestation: **ports & logistics** (terminal ↔
    shipping line, the pattern Port-i already runs commercially in Busan) or **health** (hospital ↔ BPJS Kesehatan
    claims).
  - **Then:** **manufacturing and companies**: product / batch passports, supplier ledgers, work certificates.
  - **Then:** **government-wide**: licences and permits, social aid, procurement, inter-agency reports.
  - End state: ELISE as a national privacy-preserving verification layer across sectors, one engine behind all of them.

_Catatan:_ the line to say is "Education proves it works. Ports, factories, hospitals and ministries have the same
two-party reporting problem." Point to one row of the sector table instead of reading all of it; ports are a good pick
because Port-i shows the pattern already running commercially.

## 14b. The pattern already works elsewhere

Other teams have proven parts of this model in other sectors. None of them combines institutional dual attestation
with holder-side privacy. That combination is ELISE's position.

| Reference                                    | Sector                        | What it proves                                                                                                                                                                                                                                                                       | What ELISE adds                                                                               |
| -------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| **Port-i** (Busan Port Authority + SmartM2M) | Ports & logistics             | A blockchain transhipment platform shared by terminals, shipping lines and truckers: tamper-proof data, per-party permissions for sensitive fields, AI delay prediction. ~10 shipping lines, ~10 trucking firms, 15,000 drivers (Sep 2025); full commercial rollout at Busan in 2026 | Mismatches between parties are surfaced publicly; holders control disclosure                  |
| **Terminal 3** (Hong Kong)                   | Horizontal privacy / identity | DIDs + verifiable credentials with zero-knowledge proofs, so apps query user facts without raw data; extending to AI-agent identity (Agent Auth). Raised ~US$8M                                                                                                                      | The institutional integrity side: dual attestation and public anchoring for regulated reports |
| **TradeTrust** (Singapore, IMDA)             | Trade documents               | Only document hashes go on a public chain, and documents verify across borders                                                                                                                                                                                                       | Same hash-only model, applied to personal and institutional data                              |
| **EBSI / EU Battery Passport**               | Manufacturing, government     | Verifiable credentials for supply-chain data (carbon footprint, mining certificates) and diplomas, with personal data kept off-chain                                                                                                                                                 | An interop target for Indonesian exporters                                                    |
| **MediLedger**                               | Pharma                        | Competing companies verify each other's product data without sharing business data                                                                                                                                                                                                   | The same two-party trust, for health records and claims                                       |

_Catatan:_ the message is "the market is real and the pattern works; nobody has put both halves together for Indonesia."
Check figures against the sources before presenting: Port-i in Busan Ilbo / Kookje (Sep 2025) and Viva100 (Dec 2025);
Terminal 3 on DigFin.

## 15. Timeline & growth

| Phase                     | When    | Sectors live                               | Milestone                                                                                      | Target                                 |
| ------------------------- | ------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------- | -------------------------------------- |
| **0 — MVP (now)**         | —       | Education (demo)                           | Live on Besu + Base Sepolia, full privacy stack                                                | Proven end to end                      |
| **1 — Pilot**             | 0–3 mo  | Education                                  | 1 PTN + 1 PTS, real PDDikti + Dukcapil, employer partners                                      | [N] students, [N] employers            |
| **2 — Region + sector 2** | 3–9 mo  | Education + **logistics or health**        | LLDIKTI region; first non-education pilot (terminal ↔ shipping line, or hospital ↔ BPJS)       | [N] campuses, [N] partners in sector 2 |
| **3 — Multi-sector**      | 9–24 mo | + **manufacturing, companies, government** | National education; sector packs for product passports, supplier ledgers, licences, social aid | [N] institutions, [N] sectors          |

**Growth engine:** two compounding effects. **Within a sector,** every new institution brings its users and every
checker integration raises verification volume (network effect). **Across sectors,** each new sector reuses the same
engine — near-zero marginal build cost — so the platform's reach widens without rebuilding. [Add your own target
numbers / LoI / pilot commitments where marked.]

## 16. Conclusion

- **One idea:** your data stays with you; only the proof travels. ELISE is a privacy-preserving trust layer, and higher
  education is its first use case — not its limit.
- **Proven today, live:** data stays at the source (only hashes on-chain), two parties attest without exchanging data,
  the holder chooses what to reveal, credentials can't be linked across contexts, the holder is provably the owner, the
  data owner sees who checked their data, verification runs in the browser against a public anchor, and AI only ever
  advises — it never decides.
- **Why Web3:** trust without a single controlling party. No one authority — not even Kemdikti — can silently rewrite
  history; misuse is detected in public, not hidden.
- **Team:** [members and roles].
- Closing: _"Your data stays yours. Only the proof travels."_
