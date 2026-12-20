// Student profile data SIAKAD keeps besides grades: campus e-mail, intake year, academic status, and a pas foto.
// Simulation: e-mail domains end in .example, and every photo is a generated placeholder (no real faces).

export type StudentStatus = 'aktif' | 'cuti' | 'keluar' | 'lulus'
export const STORED_STATUSES = ['aktif', 'cuti', 'keluar'] as const

/** Program-level data printed on a student card. */
export const PROGRAM_INFO: Record<string, { prodi: string; fakultas: string; jenjang: string; emailDomain: string }> = {
  'KSA/S1-INFORMATIKA': { prodi: 'Informatika', fakultas: 'Fakultas Ilmu Komputer', jenjang: 'S1', emailDomain: 'mhs.kampus-a.example' },
  'KSB/S1-SISTEM-INFORMASI': {
    prodi: 'Sistem Informasi',
    fakultas: 'Fakultas Teknologi Informasi',
    jenjang: 'S1',
    emailDomain: 'mhs.kampus-b.example',
  },
}

export type Profile = {
  email: string
  prodi: string
  fakultas: string
  jenjang: string
  angkatan: string
  status: StudentStatus
}

/** "Siti Rahmawati" → "siti.rahmawati@<domain>". */
export const campusEmail = (name: string, domain: string) =>
  `${name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z\s]/g, '')
    .trim()
    .split(/\s+/)
    .join('.')}@${domain}`

/** Intake year from the NIM's first two digits (23… → 2023). */
export const intakeOf = (nim: string) => `20${nim.slice(0, 2)}`

const PALETTE = [
  ['#dbe7fb', '#7d9fd6'],
  ['#e3f1e6', '#7fb08c'],
  ['#f6e7d7', '#c99a6b'],
  ['#ece3f5', '#9f86c0'],
  ['#f7e1e1', '#c98585'],
  ['#e0f0f2', '#6fa9b0'],
] as const

function hashOf(s: string) {
  let h = 2166136261
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h
}

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0]?.toUpperCase() ?? '')
    .join('')

/**
 * A 3×4 placeholder pas foto: a neutral silhouette on a colour picked from the NIM, with the initials. Deterministic,
 * so the same student always gets byte-for-byte the same file (and the same SHA-256 on the card).
 */
export function placeholderPhoto(nim: string, name: string): string {
  const [bg, fg] = PALETTE[hashOf(nim) % PALETTE.length] as readonly [string, string]
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400" width="300" height="400">',
    `<rect width="300" height="400" fill="${bg}"/>`,
    `<circle cx="150" cy="150" r="70" fill="${fg}"/>`,
    `<path d="M30 400c0-90 54-150 120-150s120 60 120 150z" fill="${fg}"/>`,
    `<text x="150" y="372" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="34" font-weight="700" fill="#ffffff" letter-spacing="4">${initialsOf(name)}</text>`,
    '</svg>',
  ].join('')
}
