# Threat model: chain and privacy

What ELISE defends against on the chain side and in public verification, what was fixed after the blockchain/privacy
review, and what is still open. The AI threat model is in [ai.md](../ai.md).

## Parties and trust

| Party                         | Holds                                      | Trusted for                                            | Not trusted for                                                   |
| ----------------------------- | ------------------------------------------ | ------------------------------------------------------ | ----------------------------------------------------------------- |
| Campus (program key)          | SIAKAD, per-student salts, its campus key  | Its own report, diplomas, KTM, documents, payment book | Agreeing with itself, rewriting history, hiding unbooked payments |
| PDDikti (`AUTHORITY`)         | Neo Feeder data, the attester key          | Recomputing the root from what Feeder received         | Copying the campus root instead of recomputing                    |
| Council (`GovernanceCouncil`) | Admin of every contract                    | Key rotation, roles, pauses, after a public timelock   | Silent or immediate changes                                       |
| Consortium RPC (Besu)         | Chain state                                | Availability                                           | Correctness of any verified record (proven against the anchor)    |
| QBFT validators (4)           | Block production and commit seals          | ≥ 2/3 honest: blocks after the last anchor             | Anything once the block is anchored (the anchor decides)          |
| Public chain (Base Sepolia)   | Consortium block hashes (`AnchorRegistry`) | Ordering and immutability of anchors                   | -                                                                 |
| Anyone with a link            | The package in the URL fragment            | -                                                      | Learning more than the holder chose to reveal                     |

## Fixed in wave 1

| Finding                                | Severity | Fix                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit-reveal copy attack              | High     | `AcademicAnchor.attestRoot` reverts with `RoundRevealing` once either side revealed in the round, so PDDikti can't wait for the campus reveal and re-seal its root. After PDDikti reveals, the campus can only open a new round (`commitRoot`: a revision with a reason hash that clears PDDikti's seal, so PDDikti seals again independently). The attester shows such a round as `locked`. |
| Verifier fail-open                     | High     | A diploma or KTM is "Genuine and valid" only when its storage is proven at the anchored block. Otherwise (proof unavailable, issued after the last anchor) it reads "Verified — awaiting anchor" (`provisional`) in amber, in the verifier and in the employer API (`provisional`, `assurance`). Grade proofs, receipts and documents say they were checked against the consortium chain.    |
| RPC linkability (partial)              | High     | The public `/rpc` proxy (`infra/deploy/public-shim.mjs`, rules in `public-rpc-policy.mjs`) serves only the verifier's own reads: no `eth_getLogs`, raw storage, balances or transaction lookups; `eth_call` only with the verifier's selectors; `ObjectionRegistry` and `EthereumDIDRegistry` not at all. Payment and fund reads stay keyed by salted hashes.                                |
| Unsalted NIM in a document `ref`       | Medium   | `ref = keccak256(context ‖ salt)` with a 32-byte random salt kept at the campus; an SK's ref no longer falls to hashing a cohort's NIMs. Old rows keep their recorded ref.                                                                                                                                                                                                                   |
| Council could shorten its own timelock | Medium   | `GovernanceCouncil.minDelay` is immutable and set at deployment (`COUNCIL_MIN_DELAY`, 7 days in production, 120 s in the local demo); `setDelay` reverts below it.                                                                                                                                                                                                                           |
| One key as PDDikti and campus          | Medium   | `AcademicAnchor` reverts with `RoleConflict` when a campus key gets `AUTHORITY` or an `AUTHORITY` holder becomes a program key (`registerProgram`, `rotateIssuer`, `grantRole`).                                                                                                                                                                                                             |

## Fixed in wave 2A: unlinkability

| Finding                                                    | Severity | Fix                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One wallet in every context                                | High     | The browser derives one key per context (diploma, card, fund, objection, payment, did) from the wallet (`contextPrivateKey`); each address is registered with its own signature and stored only in the portal database. Services write each context to its own address, and signatures for a context are made with its key. No address appears in two contexts. |
| Fund and KTM trail keyed by the NIM hash a diploma reveals | High     | Each semester report carries a reserved `@KTM` and `@DANA` record per student, salted for that context from the semester salt. `StudentCardRegistry` and `EducationFund` accept only their own reserved record, so `CardIssued.subject` and `Authorized.nimHash` (and their calldata) never equal a diploma's `sources[].nimHash` or a grade proof's leaf.      |
| Objection subject = grade-leaf NIM hash                    | Medium   | `ObjectionFiled.subject` is the NIM hash salted for objections (`contextSalt(semesterSalt, "objection")`); the campus maps it back through its own database.                                                                                                                                                                                                    |

Tested end to end by `infra/local/test/demo.test.ts` (`checkUnlinkable`): after the demo story, every student address in
`DiplomaMinted`, `CardIssued`, `Authorized`, `ObjectionFiled`, `RefundRecorded` and `DIDAttributeChanged` is that
student's address for that context and never their wallet, no address is in two contexts, and no log or transaction of
the card, fund, payment, objection or DID contracts contains one of the NIM hashes Siti's diploma discloses.

Residual linkage, accepted:

- **Within one credential.** A diploma VC signs the per-semester salted NIM hash of every semester it draws on
  (`sources[].nimHash`, needed to verify the revealed courses against each semester root), so one diploma links the
  student's own semesters, and a grade proof of semester S shares that semester's NIM hash with the diploma.
- **Within one context.** All scholarships of a student go to the same `fund` address, all refunds to the same
  `payment` address, every KTM to the same `card` address.
- **Off-chain.** The portal database knows which addresses belong to one student (it must, to send each service the
  right one), and the campus knows every salt. A leak of the portal database or of the campus salts links the
  contexts again; the chain alone does not.
- **Timing and amounts.** Transactions of different contexts for one student may be close in time (e.g. a KIP payout
  and its refund); nothing hides timing. Amounts are committed, not public.
- **Privy wallets** derive the context seed from a signature over a fixed message. This relies on deterministic
  (RFC 6979) signing by the wallet; a wallet that signs non-deterministically would derive different addresses on
  another device, and the wallet card would ask to register again.
- **Accounts registered before wave 2A** keep using their one wallet everywhere until the student registers again.

## Fixed in wave 2 (verification without trusting ELISE servers)

| Finding                                    | Severity | Fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Grade proofs, receipts, documents unproven | High     | `@elise/stateproof` proves `AcademicAnchor` (both histories, round reveal flags, `alignedRoot`; status recomputed), `PaymentLedger` (entry + refund), `EducationFund` (disbursement + fund name hash) and `DocumentRegistry` (claimants + each record, revocation included) at the anchored block. Slots come from `src/layout.ts`, pinned to `forge inspect … storageLayout` by a unit test. Same outcome model as diplomas and KTM: proven → green; written after the anchor or no proof → "Verified — awaiting anchor"; contradiction → fail (`invalid`).                   |
| QBFT seals not checked                     | Medium   | The verifier parses QBFT `extraData`, recovers every commit seal over the QBFT block hash (seals emptied, round kept: Besu `calculateDataHashForCommittedSeal`, checked against a real Besu block) and requires ⌈2n/3⌉ distinct signers from the validator set pinned in its own `config.json` (`docs/deployments/consortium/validators.json`). On the anchored block it is an extra check; for a record written after the last anchor it proves the storage at the latest sealed block ("sealed by 3 of 4 consortium validators, awaiting public anchor", still provisional). |
| Raw proofs could walk the payment ledger   | Medium   | The public proxy serves `eth_getProof` on `PaymentLedger` / `EducationFund` only at the slots of a salted key the same client just read with `eth_call` (10 minutes); `AcademicAnchor` and `DocumentRegistry` proofs expose nothing their served calls don't.                                                                                                                                                                                                                                                                                                                  |

## Fixed in wave 2C: holder binding

| Finding                           | Severity | Fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Diploma and KTM links were bearer | Medium   | Challenge–response (`@elise/credentials` `holder.ts`). The verifier page (or verify-api for an employer) issues a request naming its origin (or `api:<organisation>`), the credential, the holder address proven on-chain, a 128-bit nonce and a 5-minute expiry. The student signs it as EIP-712 (`ELISE holder proof`, consortium chain id, DiplomaSBT / StudentCardRegistry as `verifyingContract`) with the key of that credential's context address, in the browser. The verifier recovers the signer over its **own** chain id and contract (an answer signed for another network or contract never recovers the holder) and requires signer = proven holder, a nonce it issued (page: `sessionStorage` of the tab; API: HMAC tag bound to the API key, stateless), not expired, not used before (page: answered nonces kept until expiry; API: in-memory set). The portal refuses expired requests, requests for a credential the student doesn't hold, and requests naming another holder address, before signing. Result line in "How this was checked"; `holder` in the API response; `holderConfirmed` in the student's access log. |

Tested by `packages/credentials/test/holder.test.ts` (expiry, wrong signer, wrong nonce, replay, wrong chain id and
domain), `apps/web/test/holder-proof.test.ts` (portal refusals), `services/verify-api/test/holder.test.ts`, and end to
end in `tests/e2e/test/verify-api.test.ts` (diploma context key → confirmed, the card key → not), `diploma.test.ts`
(the verifier page in Chromium) and `portal-ktm.test.ts` (verifier request → portal signs with the card key → confirmed).

Residual, accepted:

- **Relay.** A holder can forward the request to a collaborator in real time, or sign for someone who presents the
  credential in their place; the signature only proves someone with the key took part. Mitigated by the 5-minute
  expiry, by the portal showing who asks (the verifier's origin or the API key's organisation) and telling the student
  to sign only while with that checker, and by the verifier telling the checker to accept only an answer made in front
  of them. In-person identity (photo match on the KTM, an ID check) remains the checker's job.
- **Origin is the verifier's own claim.** A malicious page can put another site's origin in a request; the student
  then signs for that origin, and the real site never issued that nonce, so it refuses the answer. The attacker gains
  only a signature they could relay live (the relay case above).
- **Key compromise.** Whoever holds the student's wallet (or its Privy login) can derive the context key and answer.
  Wallet recovery or rotation is not wired to diplomas yet (a new holder address means a new diploma or card).
- **Grade proofs and receipts stay bearer.** A grade proof carries only a salted NIM hash; tying it to the diploma
  address would link the diploma context to every grade shared (and students without a diploma have none). The
  verifier states it under each grade proof; verify-api returns `notApplicable` (grade) or `holder: null` (receipt).

## Still open

- **Validator set pinning and rotation.** The seal check is only as good as the pinned set. A validator vote
  (`qbft_proposeValidatorVote`) is not wired to the council and a new set means a new `config.json` (and
  `VALIDATORS_FILE` for verify-api); until then a rotated-in validator's seals don't count and a rotated-out one's still
  do. Plan: derive the set from council decisions recorded on the public chain, with the block from which each applies.
- **Base Sepolia finality.** The anchor is only as final as a testnet; a reorg or a testnet reset loses anchors (they
  are re-anchored by the next run). A mainnet L2 or an L1 / OpenTimestamps anchor is the plan.
- **Records newer than the last anchor** rest on ≥ 2/3 of the validators (the sealed block) or on the RPC alone (anvil,
  no pinned set) until the next anchor; the verifier shows them amber, never green. A stale sealed block can hide a
  change made after it; only the block number is shown.
- **Multi-party council.** The demo and Base Sepolia run a single Kemdikti superadmin (1 government, 0 campus
  approvals); the timelock and the public queue are the only checks. Plan: configure ≥2 government and ≥1 campus
  members, and redeploy the public council with a `minDelay` floor (the Base Sepolia council predates it).
- **Proxy is not a privacy boundary.** Anyone running a consortium node, and every consortium member, still sees all
  events and calldata. Salted hashes are the protection there, not the proxy.
