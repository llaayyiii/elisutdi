import type { Hex } from 'viem'
import { proveAnchoredSlot, readAnchorStatus } from '../core/anchor.ts'

/** CLI wrapper: print the latest anchored consortium block from the public registry. */
export async function anchorStatusCommand(): Promise<{ blockNumber: bigint; blockHash: Hex }> {
  console.log('\n======================================================')
  console.log('ELISE Anchor Status (Public Registry)')
  console.log('======================================================')

  try {
    const status = await readAnchorStatus()
    console.log(`Public RPC     : ${status.publicRpc}`)
    console.log(`Anchor Registry: ${status.anchorAddress}`)
    console.log(`Consortium Block: #${status.blockNumber.toString()}`)
    console.log(`Block Hash     : ${status.blockHash}`)
    console.log('Status         : CONNECTED TO PUBLIC CHAIN')
    console.log('======================================================\n')
    return { blockNumber: status.blockNumber, blockHash: status.blockHash }
  } catch (err) {
    console.error(`Failed to read anchor status: ${(err as Error).message}`)
    console.log('======================================================\n')
    throw err
  }
}

/** CLI wrapper: prove a consortium storage slot against the anchored block header and print the result. */
export async function anchorProveCommand(contractAddress: string, slotHex: string): Promise<void> {
  console.log('\n======================================================')
  console.log('ELISE State Proof (eth_getProof + Anchored Root)')
  console.log('======================================================')
  console.log(`Target Contract: ${contractAddress}`)
  console.log(`Storage Slot   : ${slotHex}`)
  console.log('Verifying Merkle-Patricia trie storage proof...')

  const result = await proveAnchoredSlot(contractAddress, slotHex)

  if (!result.ok) {
    console.error(`Storage proof failed: ${result.reason}`)
    console.log('======================================================\n')
    return
  }

  console.log(`\nAnchored Block : #${result.blockNumber}`)
  console.log(`Block Hash     : ${result.blockHash}`)
  console.log('Proven Slot(s) :')
  for (const [i, val] of result.values.entries()) {
    console.log(`  [${i}] ${val}`)
  }
  console.log('\nStatus: STORAGE VALUE CRYPTOGRAPHICALLY PROVEN')
  console.log('======================================================\n')
}
