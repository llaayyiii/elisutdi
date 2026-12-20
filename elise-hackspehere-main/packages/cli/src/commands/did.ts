import { createDid, type DidInspection, inspectDid } from '../core/did.ts'

/** CLI wrapper: inspect a did:ethr string and print the result. */
export function didInspectCommand(didInput: string): DidInspection {
  const result = inspectDid(didInput)

  console.log('\n======================================================')
  console.log('W3C DID Inspection (did:ethr)')
  console.log('======================================================')
  console.log(`DID String : ${result.did}`)
  console.log(`Status     : ${result.valid ? 'VALID' : 'INVALID'}`)
  if (result.address) {
    console.log(`EVM Address: ${result.address}`)
    console.log('Method     : ethr (Ethereum / Consortium)')
  } else {
    console.log('Note       : Not a did:ethr or the address checksum is invalid')
  }
  console.log('======================================================\n')

  return result
}

/** CLI wrapper: build a did:ethr from an EVM address and print it. */
export function didCreateCommand(addressInput: string): string {
  const did = createDid(addressInput)

  console.log('\n======================================================')
  console.log('W3C DID Creation')
  console.log('======================================================')
  console.log(`EVM Address: ${addressInput}`)
  console.log(`W3C DID    : ${did}`)
  console.log('======================================================\n')

  return did
}
