// HTTP clients for SIAKAD (read) and Neo Feeder (campus account: submit only).
import type { GradeRecord } from '@elise/hashing'
import { fail } from './errors.ts'
import type { SiakadGrade, SiakadGraduation, SiakadStudent, SiakadStudentSummary } from './snapshot.ts'

/** A grade row as SIAKAD lists it, with the student's and the course's name. */
export type SiakadGradeRow = SiakadGrade & { name: string; courseName: string }

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (res.status === 404)
    throw fail(404, `SIAKAD: ${((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'tidak ditemukan'}`)
  if (!res.ok) throw new Error(`SIAKAD ${res.status}: ${await res.text()}`)
  return (await res.json()) as T
}

/** One row of a bulk grade import as SIAKAD takes it. */
export type SiakadImportRow = {
  semester: number
  nim: string
  courseCode: string
  courseName: string
  credits: number
  letter: string
  score: number
}

/** `importToken`: this program's token for SIAKAD's bulk import (the only write SIAKAD authenticates). */
export function siakadClient(baseUrl: string, importToken?: string) {
  const q = (program: string, semester: number) => `program=${encodeURIComponent(program)}&semester=${semester}`
  return {
    grades: async (program: string, semester: number) =>
      (await getJson<{ grades: SiakadGradeRow[] }>(`${baseUrl}/grades?${q(program, semester)}`)).grades,
    graduations: async (program: string, semester: number) =>
      (await getJson<{ graduations: SiakadGraduation[] }>(`${baseUrl}/graduations?${q(program, semester)}`)).graduations,
    student: (program: string, nim: string) =>
      getJson<SiakadStudent>(`${baseUrl}/students/${encodeURIComponent(nim)}?program=${encodeURIComponent(program)}`),
    students: async (program: string) =>
      (await getJson<{ students: SiakadStudentSummary[] }>(`${baseUrl}/students?program=${encodeURIComponent(program)}`)).students,
    /** The pas foto file exactly as SIAKAD stores it, with its media type. */
    async photo(program: string, nim: string) {
      const res = await fetch(`${baseUrl}/students/${encodeURIComponent(nim)}/photo?program=${encodeURIComponent(program)}`)
      if (res.status === 404) throw fail(404, 'SIAKAD: foto mahasiswa tidak ditemukan')
      if (!res.ok) throw new Error(`SIAKAD ${res.status}: ${await res.text()}`)
      return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get('content-type') ?? 'application/octet-stream' }
    },
    /** The program's course catalogue (code, name, credits), from every grade SIAKAD holds. */
    courses: async (program: string) =>
      (
        await getJson<{ courses: { courseCode: string; courseName: string; credits: number }[] }>(
          `${baseUrl}/courses?program=${encodeURIComponent(program)}`,
        )
      ).courses,
    /** Bulk import, all or nothing. SIAKAD's row errors come back as `errors: [{index, error}]` on a 400. */
    async importGrades(program: string, rows: SiakadImportRow[]) {
      if (!importToken) throw fail(503, 'Impor nilai belum dikonfigurasi (SIAKAD_IMPORT_TOKEN)')
      const res = await fetch(`${baseUrl}/grades/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${importToken}` },
        body: JSON.stringify({ program, rows }),
      })
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        errors?: { index: number; error: string }[]
        inserted?: number
        updated?: number
        unchanged?: number
      }
      if (res.status === 401) throw fail(502, 'SIAKAD menolak token impor kampus ini')
      if (res.status === 400) throw Object.assign(fail(400, `SIAKAD: ${json.error ?? 'impor ditolak'}`), { rowErrors: json.errors ?? [] })
      if (!res.ok) throw new Error(`SIAKAD ${res.status}: ${JSON.stringify(json)}`)
      return { inserted: json.inserted ?? 0, updated: json.updated ?? 0, unchanged: json.unchanged ?? 0 }
    },
    importConfigured: !!importToken,
    /** Records a yudisium decision; SIAKAD's 4xx answers come back as the same status. */
    async graduate(program: string, body: { nim: string; semester: number; gpa?: string | number }) {
      const res = await fetch(`${baseUrl}/graduations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, program }),
      })
      const json = (await res.json().catch(() => ({}))) as SiakadGraduation & { error?: string }
      if (res.status >= 400 && res.status < 500) throw fail(res.status, `SIAKAD: ${json.error ?? 'permintaan ditolak'}`)
      if (!res.ok) throw new Error(`SIAKAD ${res.status}: ${JSON.stringify(json)}`)
      return json as SiakadGraduation
    },
  }
}

type FeederResponse<T> = { error_code: number; error_desc: string; data: T }

/** Feeder JSON WS ({act, token, ...} → {error_code, error_desc, data}). Pointing the URL at real Feeder changes nothing else. */
export function feederClient(url: string, username: string, password: string) {
  async function call<T>(body: Record<string, unknown>): Promise<T> {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const json = (await res.json()) as FeederResponse<T>
    if (json.error_code !== 0) throw Object.assign(new Error(`Neo Feeder: ${json.error_desc}`), { feederCode: json.error_code })
    return json.data
  }
  const token = async () => (await call<{ token: string }>({ act: 'GetToken', username, password })).token
  return {
    /** Returns the Feeder submission id. */
    async sendGrades(program: string, semester: number, records: GradeRecord[]) {
      return (
        await call<{ id: number }>({ act: 'InsertNilaiPerkuliahanKelas', token: await token(), record: { program, semester, records } })
      ).id
    },
  }
}
