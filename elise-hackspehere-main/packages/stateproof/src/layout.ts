// The storage variables and struct fields @elise/stateproof reads, exactly as `forge inspect <Contract> storageLayout`
// reports them: a variable's base slot, and per struct field [slot within the struct, byte offset in that slot, bytes].
// test/layout.test.ts pins this against test/storage-layout.json (and against forge itself when Foundry is installed),
// so a contract change that moves a slot fails a test instead of silently making every proof read zero.

export type Field = readonly [slot: number, offset: number, bytes: number]

export const STORAGE_LAYOUT = {
  vars: {
    DiplomaSBT: { _owners: 2, credentials: 8 },
    StudentCardRegistry: { cards: 3 },
    AcademicAnchor: { issuerEntries: 4, authorityEntries: 5, rounds: 7, alignedRoot: 8 },
    DocumentRegistry: { documents: 0, claimants: 1 },
    PaymentLedger: { entries: 3, refunds: 5 },
    EducationFund: { funds: 3, disbursements: 4 },
  },
  /** every field of each struct, plus its size in 32-byte words */
  structs: {
    'DiplomaSBT.Credential': {
      words: 6,
      fields: {
        credentialHash: [0, 0, 32],
        programId: [1, 0, 32],
        sourceRoot: [2, 0, 32],
        reasonHash: [3, 0, 32],
        subject: [4, 0, 32],
        issuer: [5, 0, 20],
        semesterId: [5, 20, 4],
        revoked: [5, 24, 1],
      },
    },
    'StudentCardRegistry.Card': {
      words: 8,
      fields: {
        programId: [0, 0, 32],
        cardHash: [1, 0, 32],
        subject: [2, 0, 32],
        reasonHash: [3, 0, 32],
        holder: [4, 0, 20],
        issuer: [5, 0, 20],
        semesterId: [5, 20, 4],
        issuedAt: [5, 24, 8],
        validUntil: [6, 0, 8],
        revokedAt: [6, 8, 8],
        replacedBy: [7, 0, 32],
      },
    },
    'AcademicAnchor.Entry': {
      words: 3,
      fields: { root: [0, 0, 32], count: [1, 0, 4], timestamp: [1, 4, 8], reasonHash: [2, 0, 32] },
    },
    'AcademicAnchor.Round': {
      words: 5,
      fields: {
        issuerSeal: [0, 0, 32],
        authoritySeal: [1, 0, 32],
        issuerReason: [2, 0, 32],
        authorityReason: [3, 0, 32],
        openedAt: [4, 0, 8],
        issuerRevealed: [4, 8, 1],
        authorityRevealed: [4, 9, 1],
      },
    },
    'DocumentRegistry.Document': {
      words: 5,
      fields: {
        programId: [0, 0, 32],
        kind: [1, 0, 1],
        issuer: [1, 1, 20],
        recordedAt: [1, 21, 8],
        ref: [2, 0, 32],
        revoked: [3, 0, 1],
        reasonHash: [4, 0, 32],
      },
    },
    'PaymentLedger.Entry': {
      words: 2,
      fields: { programId: [0, 0, 32], feeType: [1, 0, 1], bankAt: [1, 1, 8], campusAt: [1, 9, 8] },
    },
    'PaymentLedger.Refund': {
      words: 5,
      fields: {
        state: [0, 0, 1],
        recipient: [0, 1, 20],
        refundReceipt: [1, 0, 32],
        amountHash: [2, 0, 32],
        receivedHash: [3, 0, 32],
        recordedAt: [4, 0, 8],
        confirmedAt: [4, 8, 8],
      },
    },
    'EducationFund.Fund': { words: 2, fields: { owner: [0, 0, 20], nameHash: [1, 0, 32] } },
    'EducationFund.Disbursement': {
      words: 7,
      fields: {
        state: [0, 0, 1],
        programId: [1, 0, 32],
        recipient: [2, 0, 20],
        amountHash: [3, 0, 32],
        receivedHash: [4, 0, 32],
        receipt: [5, 0, 32],
        authorizedAt: [6, 0, 8],
        settledAt: [6, 8, 8],
        acknowledgedAt: [6, 16, 8],
      },
    },
  },
} as const satisfies {
  vars: Record<string, Record<string, number>>
  structs: Record<string, { words: number; fields: Record<string, Field> }>
}
