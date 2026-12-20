// Writes contracts/test/fixtures/*.json from this package, for the Foundry parity tests.
import { mkdirSync, writeFileSync } from 'node:fs'
import { didFixture, fundAckFixture, merkleFixture, objectionFixture, refundFixture, sealFixture } from '../src/fixtures.ts'

const dir = new URL('../../../contracts/test/fixtures/', import.meta.url)
mkdirSync(dir, { recursive: true })
const write = (name: string, data: unknown) => writeFileSync(new URL(name, dir), `${JSON.stringify(data, null, 2)}\n`)
write('merkle.json', merkleFixture())
write('did.json', await didFixture())
write('seal.json', sealFixture())
write('fund-ack.json', await fundAckFixture())
write('refund.json', await refundFixture())
write('objection.json', await objectionFixture())
console.log('wrote contracts/test/fixtures/{merkle,did,seal,fund-ack,refund,objection}.json')
