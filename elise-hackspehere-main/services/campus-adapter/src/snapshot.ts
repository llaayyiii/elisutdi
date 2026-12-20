// Locked semester dataset in canonical-input form: every grade, one YUDISIUM record per graduate, and per student the
// reserved KTM and scholarship records (contextRecord), each salted for its context so the card and fund contracts
// never see the NIM hash a diploma or grade proof discloses.
// Pure: the salt source is injected (the store keeps one salt per student per semester, reused on revisions,
// so an unchanged grade keeps the same leaf and a student's grades and yudisium record share one nimHash).
import { contextRecord, type GradeRecord, graduationRecord } from '@elise/hashing'
import type { Hex } from 'viem'

export type SiakadGrade = { nim: string; courseCode: string; credits: number; letter: string; score: string; version: number }
export type SiakadGraduation = { nim: string; semester: number; gpa: string }
/** One student's full SIAKAD record: grades of every semester (with course names) and the yudisium decision. */
export type SiakadStudent = {
  nim: string
  name: string
  program: string
  grades: (Omit<SiakadGrade, 'nim'> & { semester: number; courseName: string })[]
  graduation: { semester: number; gpa: string } | null
  profile: SiakadProfile
}
/** What SIAKAD keeps on a student besides grades; `lulus` once a yudisium is recorded. */
export type SiakadProfile = {
  email: string
  prodi: string
  fakultas: string
  jenjang: string
  angkatan: string
  status: 'aktif' | 'cuti' | 'keluar' | 'lulus'
}
export type SiakadStudentSummary = { nim: string; name: string; program: string } & SiakadProfile

export function buildSnapshot(grades: SiakadGrade[], graduations: SiakadGraduation[], saltFor: (nim: string) => Hex): GradeRecord[] {
  const nims = new Set(grades.map(g => g.nim))
  const orphan = graduations.find(y => !nims.has(y.nim))
  if (orphan) throw new Error(`Yudisium ${orphan.nim} tanpa nilai di semester ini`)
  const records = grades.map(g => ({
    nim: g.nim,
    salt: saltFor(g.nim),
    courseCode: g.courseCode,
    credits: g.credits,
    letterGrade: g.letter,
    score: g.score,
    version: g.version,
  }))
  const contexts = [...nims].flatMap(nim => [contextRecord(nim, saltFor(nim), 'card'), contextRecord(nim, saltFor(nim), 'fund')])
  return [...records, ...graduations.map(y => graduationRecord(y.nim, saltFor(y.nim), y.gpa)), ...contexts]
}
