#!/usr/bin/env node

import { Command } from 'commander'
import { anchorProveCommand, anchorStatusCommand } from './commands/anchor.ts'
import { didCreateCommand, didInspectCommand } from './commands/did.ts'
import { hashCommand } from './commands/hash.ts'
import { nodeStatusCommand } from './commands/node.ts'
import { proofCommand } from './commands/proof.ts'
import { verifyCommand } from './commands/verify.ts'
import { type CliConfig, loadCliConfig, saveCliConfig } from './config.ts'

const program = new Command()

program
  .name('elise')
  .description('ELISE CLI: Decentralized Academic Credential Verification, Besu EVM Consortium & Base Anchoring')
  .version('0.1.0')

program
  .command('verify <filePath>')
  .description('Verify an ELISE academic credential file (W3C VC v2, .elise diploma package, student card, or Merkle proof)')
  .action(async (filePath: string) => {
    try {
      await verifyCommand(filePath)
    } catch (err) {
      console.error(`Verification error: ${(err as Error).message}`)
      process.exit(1)
    }
  })

program
  .command('hash <filePath>')
  .description('Compute SHA-256, keccak256, and the canonical dual-attestation Merkle leaf of an academic document')
  .action((filePath: string) => {
    try {
      hashCommand(filePath)
    } catch (err) {
      console.error(`Hash error: ${(err as Error).message}`)
      process.exit(1)
    }
  })

const didCmd = program.command('did').description('Inspect or create a W3C Decentralized Identifier (did:ethr)')

didCmd
  .command('inspect <did>')
  .description('Check the validity and address checksum of a did:ethr string')
  .action((didInput: string) => {
    try {
      didInspectCommand(didInput)
    } catch (err) {
      console.error(`DID error: ${(err as Error).message}`)
      process.exit(1)
    }
  })

didCmd
  .command('create <address>')
  .description('Format an Ethereum address into a standard ELISE did:ethr identity')
  .action((addressInput: string) => {
    try {
      didCreateCommand(addressInput)
    } catch (err) {
      console.error(`DID error: ${(err as Error).message}`)
      process.exit(1)
    }
  })

program
  .command('proof <filePath>')
  .description('Validate a Merkle tree proof against a consortium root')
  .action((filePath: string) => {
    try {
      const ok = proofCommand(filePath)
      if (!ok) process.exit(1)
    } catch (err) {
      console.error(`Proof error: ${(err as Error).message}`)
      process.exit(1)
    }
  })

const anchorCmd = program
  .command('anchor')
  .description('Inspect the consortium anchor status on the public chain or prove a consortium storage slot')

anchorCmd
  .command('status', { isDefault: true })
  .description('Show the latest anchored consortium block on the public chain')
  .action(async () => {
    try {
      await anchorStatusCommand()
    } catch (err) {
      console.error(`Anchor error: ${(err as Error).message}`)
      process.exit(1)
    }
  })

anchorCmd
  .command('prove <contractAddress> <slot>')
  .description('Prove a consortium contract storage slot with eth_getProof against the anchored block header')
  .action(async (contractAddress: string, slot: string) => {
    try {
      await anchorProveCommand(contractAddress, slot)
    } catch (err) {
      console.error(`State proof error: ${(err as Error).message}`)
      process.exit(1)
    }
  })

program
  .command('node [status]')
  .description('Check connectivity to the Besu QBFT consortium and the public anchoring chain')
  .action(async () => {
    try {
      await nodeStatusCommand()
    } catch (err) {
      console.error(`Network error: ${(err as Error).message}`)
      process.exit(1)
    }
  })

program
  .command('config [key] [val]')
  .description('View or change ELISE CLI configuration (consortiumRpc, publicRpc, anchorAddress)')
  .action((key?: string, val?: string) => {
    if (!key) {
      console.log(JSON.stringify(loadCliConfig(), null, 2))
      return
    }
    if (!val) {
      const cfg = loadCliConfig() as unknown as Record<string, unknown>
      console.log(`${key} = ${cfg[key]}`)
      return
    }
    saveCliConfig({ [key]: val } as unknown as Partial<CliConfig>)
    console.log(`Updated configuration: ${key} = ${val}`)
  })

program.parse(process.argv)
