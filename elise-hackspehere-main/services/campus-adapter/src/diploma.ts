// Diploma content, built only from reports both sides agreed to. Pure: the caller fetches the agreed report of
// every semester (the stored snapshot whose root is that semester's alignedRoot) and the live SIAKAD record,
// and supplies the salt source.
//
// Rules: every semester with grades up to the graduation semester must have an agreed report; the student's
// grades in it must equal what SIAKAD holds now (otherwise the campus has unreported edits); and the graduation
// semester's agreed report must contain the student's YUDISIUM record, which DiplomaSBT.mint verifies.

import {
  type CourseDisclosure,
  DIPLOMA_VC_CONTEXT,
  DIPLOMA_VC_TYPE,
  type DiplomaSource,
  type DiplomaVC,
  didOf,
  disclosureDigest,
  type GraduationProof,
  toReportRecord,
} from '@elise/credentials'
import { buildTree, canonical, type GradeRecord, isCourseRecord, isGraduation, proofFor } from '@elise/hashing'
import type { Hex } from 'viem'
import { fail } from './errors.ts'
import type { SiakadStudent } from './snapshot.ts'

export type AgreedReport = { semester: number; root: Hex; records: GradeRecord[] }
export type Transcript = {
  disclosures: CourseDisclosure[]
  sources: DiplomaSource[]
  graduation: GraduationProof
  gpa: string
  credits: number
}

/** Semesters a diploma draws on: every semester with grades up to graduation, plus the graduation semester. */
export function transcriptSemesters(student: SiakadStudent, graduationSemester: number) {
  const s = new Set(student.grades.filter(g => g.semester <= graduationSemester).map(g => g.semester))
  return [...s.add(graduationSemester)].sort((a, b) => a - b)
}

export function buildTranscript(opts: {
  student: SiakadStudent
  graduationSemester: number
  reports: AgreedReport[]
  programId: Hex
  newSalt: () => Hex
}): Transcript {
  const { student, graduationSemester, programId } = opts
  const disclosures: CourseDisclosure[] = []
  const sources: DiplomaSource[] = []
  let graduation: (GraduationProof & { gpa: string }) | undefined
  for (const semester of transcriptSemesters(student, graduationSemester)) {
    const report = opts.reports.find(r => r.semester === semester)
    if (!report) throw fail(409, `Semester ${semester} belum punya laporan yang terverifikasi`)
    const { tree, root } = buildTree(report.records)
    if (root !== report.root) throw fail(500, `Arsip laporan semester ${semester} tidak cocok dengan root-nya`)
    // the reserved KTM and scholarship records are salted for their own context: never in a diploma
    const mine = report.records.filter(r => r.nim === student.nim && (isCourseRecord(r) || isGraduation(r)))
    const reported = mine.filter(isCourseRecord)
    const live = student.grades.filter(g => g.semester === semester)
    const same = (g: (typeof live)[number]) =>
      reported.some(
        r =>
          r.courseCode === g.courseCode &&
          r.letterGrade === g.letter &&
          r.credits === g.credits &&
          Number(r.score) === Number(g.score) &&
          r.version === g.version,
      )
    if (live.length !== reported.length || !live.every(same))
      throw fail(
        409,
        `Nilai di SIAKAD untuk semester ${semester} berbeda dengan laporan yang disepakati PDDikti. Laporkan revisinya dan tunggu pemeriksaan ulang.`,
      )

    for (const r of reported) {
      disclosures.push({
        salt: opts.newSalt(),
        semesterId: semester,
        title: live.find(g => g.courseCode === r.courseCode)?.courseName ?? r.courseCode,
        record: toReportRecord(r),
        proof: proofFor(tree, r, programId, semester).proof,
      })
    }
    const first = mine[0]
    if (first) sources.push({ semesterId: semester, root, nimHash: canonical(first)[0] })
    const grad = semester === graduationSemester ? mine.find(isGraduation) : undefined
    if (grad)
      graduation = {
        record: toReportRecord(grad),
        proof: proofFor(tree, grad, programId, semester).proof,
        gpa: Number(grad.score).toFixed(2),
      }
  }
  if (!graduation)
    throw fail(
      409,
      `Yudisium ${student.nim} belum ada di laporan semester ${graduationSemester} yang disepakati PDDikti. Laporkan semesternya dan tunggu pemeriksaan.`,
    )
  if (student.graduation && Number(student.graduation.gpa).toFixed(2) !== graduation.gpa)
    throw fail(409, `IPK yudisium di SIAKAD berbeda dengan laporan yang disepakati PDDikti`)
  const { gpa, ...proof } = graduation
  return { disclosures, sources, graduation: proof, gpa, credits: disclosures.reduce((n, d) => n + d.record.credits, 0) }
}

/** The unsigned VC v2 for a transcript. `id` should be unique and not reveal the NIM. */
export function diplomaVc(opts: {
  id: string
  issuer: Hex
  campusName: string
  programTitle: string
  programId: Hex
  graduationSemester: number
  holder: Hex
  studentName: string
  transcript: Transcript
  issuedAt: Date
}): DiplomaVC {
  const t = opts.transcript
  const source = t.sources.find(s => s.semesterId === opts.graduationSemester)
  if (!source) throw new Error('semester yudisium tidak ada di sumber transkrip')
  return {
    '@context': [...DIPLOMA_VC_CONTEXT],
    type: [...DIPLOMA_VC_TYPE],
    id: opts.id,
    issuer: { id: didOf(opts.issuer), name: opts.campusName },
    validFrom: opts.issuedAt.toISOString(),
    credentialSubject: {
      id: didOf(opts.holder),
      name: opts.studentName,
      achieved: {
        title: opts.programTitle,
        awardingBody: opts.campusName,
        semesterId: opts.graduationSemester,
        credits: t.credits,
        gpa: t.gpa,
        courseCount: t.disclosures.length,
        courseDigests: t.disclosures.map(disclosureDigest).sort(),
      },
      elise: {
        programId: opts.programId,
        semesterId: opts.graduationSemester,
        sourceRoot: source.root,
        subject: t.graduation.record.nimHash,
        sources: t.sources,
      },
    },
  }
}
