# @elise/cli

> ELISE's decentralized academic-credential trust layer as both a **command-line tool** and a **programmatic SDK**. One install exposes ELISE's blockchain mechanism end to end: a Besu QBFT consortium plus public-chain (Base) anchoring, W3C Verifiable Credentials with `did:ethr` issuers, canonical dual-attestation Merkle leaves and proofs, and trust-minimized state proofs (`eth_getProof` against anchored block headers).

```bash
npm install @elise/cli      # SDK + CLI (installs the `elise` binary)
```

- **CLI** — run `elise ...` (or `npx @elise/cli ...`) in the terminal.
- **SDK** — `import { verifyCredential } from '@elise/cli'` in your own code.

The CLI is a thin printing layer over the SDK, so both paths run exactly the same verification logic.

## Capabilities

| Capability                                                   | CLI command                        | SDK function(s)                                                             |
| ------------------------------------------------------------ | ---------------------------------- | --------------------------------------------------------------------------- |
| Verify a credential (VC v2 / diploma package / Merkle proof) | `elise verify <file>`              | `verifyCredential(input)`                                                   |
| Hash a document and compute its canonical Merkle leaf        | `elise hash <file>`                | `hashDocument(bytes)`, `sha256Hex`, `keccak256Hex`, `canonicalLeaf(record)` |
| Inspect / create a `did:ethr` identity                       | `elise did inspect\|create ...`    | `inspectDid(did)`, `createDid(address)`                                     |
| Verify a Merkle proof                                        | `elise proof <file>`               | `verifyProof(input)`                                                        |
| Read the latest anchored consortium block                    | `elise anchor status`              | `readAnchorStatus(config?)`                                                 |
| Prove a consortium storage slot against the anchor           | `elise anchor prove <addr> <slot>` | `proveAnchoredSlot(addr, slot, config?)`                                    |
| Check consortium / public network connectivity               | `elise node status`                | `networkStatus()`, `consortiumStatus()`, `publicStatus()`                   |
| Read / change configuration                                  | `elise config [key] [val]`         | `loadCliConfig()`, `saveCliConfig(partial)`                                 |

## CLI usage

```bash
# Verify a diploma package, W3C VC, or Merkle proof file
elise verify ./diploma.elise
elise verify ./diploma-vc.json

# Hash a document (adds the canonical Merkle leaf when the file is a JSON grade record)
elise hash ./transcript.pdf
elise hash ./grade-record.json

# did:ethr
elise did create 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955
elise did inspect did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955

# Verify a standalone Merkle proof ({ root, leaf, proof })
elise proof ./merkle-proof.json

# Public-chain anchoring and trust-minimized state proofs
elise anchor status
elise anchor prove 0xYourContract 0x0000000000000000000000000000000000000000000000000000000000000008

# Network status
elise node status

# Configuration (stored at ~/.config/elise/config.json)
elise config
elise config consortiumRpc http://127.0.0.1:8545
elise config publicRpc https://sepolia.base.org
```

Output is English by default.

## SDK usage

Every export is a pure, typed function that returns data — nothing prints to stdout.

### Verify a credential

```ts
import { verifyCredential } from '@elise/cli'

// Accepts raw file text (JSON or an encoded shared link) or an already-parsed object.
const result = await verifyCredential(fileText)
// => { format: 'elise-package' | 'w3c-vc' | 'merkle-proof' | 'unknown',
//      valid: boolean, issuer?, subject?, details, checks: [{ name, ok, message }] }
if (result.valid) console.log('Verified', result.format)
```

### Hashing and canonical Merkle leaves

```ts
import { hashDocument, sha256Hex, keccak256Hex, canonicalLeaf } from '@elise/cli'

const h = hashDocument(new Uint8Array(fileBytes))
// => { size, sha256, keccak256, merkleLeaf? }

sha256Hex(bytes) // 0x...
keccak256Hex(bytes) // 0x...

// Canonical dual-attestation leaf for a grade record (the leaf the contract recomputes on-chain)
const leaf = canonicalLeaf({
  nim: '2305110001',
  salt: '0x…', // 32 bytes
  courseCode: 'IF2201',
  credits: 3,
  letterGrade: 'A',
  score: '88.50',
  version: 1,
})
// => { leaf, nimHash, courseCode, credits, letterGrade, scoreX100, version, graduation }
```

### DID (did:ethr)

```ts
import { createDid, inspectDid } from '@elise/cli'

createDid('0x14dC79964da2C08b23698B3D3cc7Ca32193d9955') // 'did:ethr:0x14dC79…'
inspectDid('did:ethr:0x14dC79…') // { did, address, valid }
```

### Merkle proofs

```ts
import { verifyProof } from '@elise/cli'

verifyProof({ root: '0x…', leaf: '0x…', proof: ['0x…', '0x…'] }) // boolean
```

### Anchoring and state proofs

```ts
import { readAnchorStatus, proveAnchoredSlot } from '@elise/cli'

const anchor = await readAnchorStatus()
// => { publicRpc, anchorAddress, blockNumber, blockHash }

// Prove a consortium contract storage slot against the anchored block header (eth_getProof).
// The consortium RPC is not trusted; only the anchored block hash is.
const proof = await proveAnchoredSlot('0xContract', '0x…slot')
// => { ok: true, blockNumber, blockHash, timestamp, values } | { ok: false, reason }
```

### Network status and configuration

```ts
import { networkStatus, loadCliConfig, saveCliConfig } from '@elise/cli'

await networkStatus() // { consortium: { online, chainId, head, peers, validators? }, public: {...} }

const cfg = loadCliConfig() // defaults merged with ~/.config/elise/config.json
saveCliConfig({ publicRpc: 'https://…' }) // persists a change
```

Anchoring/state-proof/network helpers accept an optional `config` argument so you can target any
consortium or public RPC without touching the on-disk config.

## Publishing to npm

```bash
cd packages/cli
pnpm build       # bundles dist/cli.js (bin) + dist/index.js (library) and emits dist/*.d.ts
pnpm pack:check  # audits the tarball (no sources/secrets; required entries present)
npm publish --access public
```

The `prepack` script rebuilds `dist/` before the tarball is created. The `@elise/*` workspace packages are
bundled into `dist`, so the published package runs standalone; `viem`, `commander`, and
`@openzeppelin/merkle-tree` remain runtime dependencies.

## Security

- **No command injection** — external processes are spawned with an isolated argument vector, never a raw shell.
- **Strict path validation** — directory-traversal (`../`) attempts are rejected.
- **Secure file permissions** — local config under `~/.config/elise/` is written with POSIX `0o700` / `0o600`.
- **Pre-publish auditing** — `pack:check` verifies the npm tarball is free of sources and secrets.

## License

MIT
