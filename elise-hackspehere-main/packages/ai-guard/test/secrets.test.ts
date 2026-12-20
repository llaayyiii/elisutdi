// Secret masking for untrusted evidence, the leak check on model output, and the shared remediation tables.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEADLINE_DAYS, isAllowedReference, maskSecrets, PRIORITY, SEVERITIES, secretLeaks } from '../src/index.ts'

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
const EVIDENCE = [
  "GET /api/mahasiswa/nilai?id=1' HTTP/1.1",
  'Host: siakad.kampus-simulasi.ac.id',
  `Authorization: Bearer ${JWT}`,
  'Cookie: PHPSESSID=9f8e7d6c5b4a39281706f5e4d3c2b1a0; lang=id',
  'X-Auth-Token: 7c1e0a9b3d5f4e2a8b6c',
  'X-Api-Key: sk_live_51Habcdefghijklmnop',
  '',
  'HTTP/1.1 500 Internal Server Error',
  'Set-Cookie: SESSIONID=abcdef1234567890; Path=/; HttpOnly',
  'Kontak: budi.santoso@kampus-simulasi.ac.id, WA 0812-3456-7890 atau +62 812 3456 7890',
  '{"nik":"3201234567890123","password":"Rahasia123!","api_key":"abcd1234efgh5678","db_password":"Db$andi2026","smtpPassword":"Smtp#Kunci99"}',
  'DB_PASSWORD=EnvSandi2026 CLIENT_SECRET: yamlRahasia77',
  'kartu 4111 1111 1111 1111',
  'login=siti&pass=SandiRahasia9&remember=1',
  '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----',
].join('\n')

test('maskSecrets: tokens, cookies, keys, passwords, e-mail, phones, 16-digit numbers and private keys become placeholders', () => {
  const m = maskSecrets(EVIDENCE)
  for (const secret of [
    JWT,
    '9f8e7d6c5b4a39281706f5e4d3c2b1a0',
    '7c1e0a9b3d5f4e2a8b6c',
    'sk_live_51Habcdefghijklmnop',
    'abcdef1234567890',
    'budi.santoso@kampus-simulasi.ac.id',
    '0812-3456-7890',
    '+62 812 3456 7890',
    '3201234567890123',
    'Rahasia123!',
    'abcd1234efgh5678',
    '4111 1111 1111 1111',
    'SandiRahasia9',
    'Db$andi2026',
    'Smtp#Kunci99',
    'EnvSandi2026',
    'yamlRahasia77',
    'MIIEowIBAAKCAQEA',
  ])
    assert.ok(!m.text.includes(secret), `masih ada: ${secret}`)
  assert.match(m.text, /Authorization: Bearer \[JWT\]/)
  assert.match(m.text, /Set-Cookie: SESSIONID=\[COOKIE\]; Path=\/; HttpOnly/, 'cookie attributes stay: they are what a fix is about')
  assert.match(m.text, /"password":"\[SANDI\]"/)
  assert.match(m.text, /Host: siakad\.kampus-simulasi\.ac\.id/, 'the host is not a secret')
  assert.match(m.text, /GET \/api\/mahasiswa\/nilai\?id=1'/)
  for (const k of ['jwt', 'cookie', 'kunci_api', 'rahasia', 'sandi', 'email', 'telepon', 'nomor_16', 'kunci_privat'])
    assert.ok((m.counts as Record<string, number>)[k], `tanpa hitungan ${k}`)
  assert.ok(m.originals.includes('Rahasia123!'))
  assert.equal(maskSecrets(m.text).text, m.text, 'masking twice changes nothing')
})

test('secretLeaks: real-looking secrets and masked originals are caught; placeholders, variables, example.com are not', () => {
  const m = maskSecrets(EVIDENCE)
  assert.ok(secretLeaks(`Authorization: Bearer ${JWT}`).length)
  assert.ok(secretLeaks('Kunci lama sk_live_51Habcdefghijklmnop harus diganti').length)
  assert.ok(secretLeaks('Sandi Rahasia123! terlihat di jawaban', m.originals).length)
  assert.ok(secretLeaks("$db = new PDO($dsn, 'app', password: 'Sup3rRahasia')").length, 'hard-coded password')
  assert.ok(secretLeaks('hubungi budi@kampus.ac.id').length)
  assert.deepEqual(secretLeaks('Authorization: Bearer [TOKEN]'), [])
  const variable = ['$', '{token}'].join('')
  assert.deepEqual(secretLeaks(`const password = process.env.DB_PASSWORD\nheaders: { authorization: \`Bearer ${variable}\` }`), [])
  assert.deepEqual(secretLeaks('Kirim ke admin@example.com untuk contoh.'), [])
})

test('remediation tables: priority and deadline per severity; references only https on the allow-list', () => {
  assert.deepEqual(
    SEVERITIES.map(s => [PRIORITY[s], DEADLINE_DAYS[s]]),
    [
      ['Kritis', 3],
      ['Tinggi', 7],
      ['Sedang', 30],
      ['Rendah', 90],
    ],
  )
  for (const ok of [
    'https://cwe.mitre.org/data/definitions/89.html',
    'https://owasp.org/Top10/A01_2021-Broken_Access_Control/',
    'https://www.owasp.org/index.php',
    'https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html',
    'https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP',
    'https://portswigger.net/web-security/csrf',
  ])
    assert.ok(isAllowedReference(ok), ok)
  for (const bad of [
    'http://owasp.org/',
    'https://portswigger.net/burp/pro',
    'https://owasp.org.evil.com/',
    'https://evil.com/?u=https://owasp.org',
    'https://user@owasp.org/',
    'https://owasp.org:8443/',
    'javascript:alert(1)',
    'nota-url',
  ])
    assert.ok(!isAllowedReference(bad), bad)
})
