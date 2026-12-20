import { consortiumStatus, type EndpointStatus, publicStatus } from '../core/node.ts'

/** CLI wrapper: probe both networks and print their status. */
export async function nodeStatusCommand(): Promise<void> {
  console.log('\n======================================================')
  console.log('ELISE Network & Node Status')
  console.log('======================================================')

  const [consortium, publicNet] = await Promise.all([consortiumStatus(), publicStatus()])

  console.log('[1] Consortium EVM (Besu QBFT)')
  console.log(`    Endpoint : ${consortium.endpoint}`)
  printEndpoint(consortium, c => {
    console.log(`    Chain ID : ${c.chainId}`)
    console.log(`    Head     : #${c.head}`)
    console.log(`    Peers    : ${c.peers}`)
    console.log(`    Consensus: QBFT (${c.validators !== undefined ? `${c.validators} validator(s)` : 'N/A'})`)
  })

  console.log('\n[2] Public Network (Anchoring Chain)')
  console.log(`    Endpoint : ${publicNet.endpoint}`)
  printEndpoint(publicNet, c => {
    console.log(`    Chain ID : ${c.chainId}`)
    console.log(`    Head     : #${c.head}`)
  })

  console.log('======================================================\n')
}

function printEndpoint(status: EndpointStatus, details: (s: EndpointStatus) => void): void {
  if (status.online) {
    details(status)
    console.log('    Status   : ONLINE')
  } else {
    console.log(`    Status   : OFFLINE / UNREACHABLE (${status.error})`)
  }
}
