// Creates a portal account. The password comes from ELISE_NEW_PASSWORD or is read from stdin, never from argv.
//   node scripts/add-user.ts --login admin.ksa --name "Admin Prodi" --role admin --program KSA/S1-INFORMATIKA
//   node scripts/add-user.ts --login 2305110002 --name "Siti" --role mahasiswa --program KSA/S1-INFORMATIKA --nim 2305110002 --wallet 0x…
//   node scripts/add-user.ts --login pddikti --name "Petugas" --role pemerintah --agency PDDIKTI
//   node scripts/add-user.ts --login superadmin --name "Superadmin" --role pemerintah --agency KEMDIKTI --superadmin
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { isAddress } from 'viem'
import { openDb } from '../lib/db.ts'
import { hashPassword, MIN_PASSWORD_LENGTH } from '../lib/password.ts'
import { AGENCIES, type Agency, ROLES, type Role } from '../lib/permissions.ts'

const { values: a } = parseArgs({
  options: {
    login: { type: 'string' },
    name: { type: 'string' },
    role: { type: 'string' },
    program: { type: 'string' },
    nim: { type: 'string' },
    agency: { type: 'string' },
    wallet: { type: 'string' },
    superadmin: { type: 'boolean', default: false },
  },
})

function stop(msg: string): never {
  console.error(msg)
  process.exit(1)
}

if (!a.login || !a.name || !a.role) stop('wajib: --login, --name, --role')
if (!ROLES.includes(a.role as Role)) stop(`--role salah satu dari ${ROLES.join(', ')}`)
if (a.agency && !AGENCIES.includes(a.agency as Agency)) stop(`--agency salah satu dari ${AGENCIES.join(', ')}`)
if (a.wallet && !isAddress(a.wallet, { strict: false })) stop('--wallet bukan alamat yang valid')
if (a.superadmin && a.role !== 'pemerintah') stop('--superadmin hanya untuk --role pemerintah')

let password = process.env.ELISE_NEW_PASSWORD ?? ''
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  password = (await rl.question('Kata sandi: ')).trim()
  rl.close()
}
if (password.length < MIN_PASSWORD_LENGTH) stop(`kata sandi minimal ${MIN_PASSWORD_LENGTH} karakter`)

const db = openDb(process.env.ELISE_DATA_DIR?.trim() || '.data')
const id = db.createUser({
  login: a.login,
  name: a.name,
  role: a.role as Role,
  program: a.program ?? null,
  nim: a.nim ?? null,
  agency: (a.agency as Agency | undefined) ?? null,
  wallet: a.wallet ?? null,
  superadmin: a.superadmin,
  passwordHash: await hashPassword(password),
})
db.close()
console.log(`akun #${id} (${a.login}, ${a.role}) dibuat`)
