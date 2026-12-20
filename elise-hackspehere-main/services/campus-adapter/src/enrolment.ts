// Proof that a student is enrolled, for a scholarship application: SIAKAD says "aktif", and the student is in the
// program's newest Terverifikasi report (the same search a KTM uses, see findEnrolment). The answer carries the
// student's reserved scholarship record from that report (salted for scholarships only, never the NIM hash of their
// grades) with its Merkle proof, so the funder's service can check it on-chain (AcademicAnchor.verifyRecord), bind it
// to the NIM through the record's salt, and authorize EducationFund with it.
import { toReportRecord } from '@elise/credentials'
import type { GradeRecord } from '@elise/hashing'
import type { Hex } from 'viem'
import { findEnrolment } from './cards.ts'
import type { siakadClient } from './clients.ts'
import type { AgreedReport } from './diploma.ts'
import { fail } from './errors.ts'

export type EnrolmentProof = { nim: string; name: string; status: 'aktif'; semester: number; record: GradeRecord; proof: Hex[] }

export async function enrolmentProof(
  d: {
    program: string
    programId: Hex
    siakad: ReturnType<typeof siakadClient>
    agreedReport: (semester: number) => Promise<AgreedReport>
  },
  nimIn: string,
): Promise<EnrolmentProof> {
  const nim = nimIn.trim()
  if (!/^[0-9A-Za-z]{4,20}$/.test(nim)) throw fail(400, 'NIM tidak valid')
  const student = await d.siakad.student(d.program, nim)
  if (student.profile.status !== 'aktif')
    throw fail(409, `Status mahasiswa di SIAKAD ${student.profile.status}: hanya mahasiswa aktif yang bisa diverifikasi`)
  const e = await findEnrolment(student, d.programId, d.agreedReport, 0, 'fund')
  const report = await d.agreedReport(e.semester)
  const record = report.records.find(
    r => r.nim === nim && r.courseCode === e.record.courseCode && toReportRecord(r).nimHash === e.record.nimHash,
  )
  if (!record) throw fail(409, 'Record mahasiswa tidak ada di laporan terverifikasi')
  return { nim, name: student.name, status: 'aktif', semester: e.semester, record, proof: e.proof }
}
