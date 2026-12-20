// What a student sees of their own record: grades per semester, the semester's chain status, and a verifier link per
// course whose grade is in the agreed report. Server only.
import { gradePackageFromProof } from '@elise/credentials'
import { chainConfigured, programSemester } from './chain.ts'
import { config } from './config.ts'
import { gradeLink } from './links.ts'
import type { PortalUser } from './permissions.ts'
import { campusApi, type Status, type StudentRecord } from './services.ts'

export type CourseView = StudentRecord['grades'][number] & { link: string | null }
export type SemesterView = { semester: number; status: Status | null; reported: boolean; courses: CourseView[] }

export async function studentOverview(user: PortalUser) {
  const api = campusApi(user)
  const nim = user.nim as string
  const rec = await api.student(nim)
  if (!rec.ok) return { ok: false as const, error: rec.error }
  const semesters = [...new Set(rec.data.grades.map(g => g.semester))].sort((a, b) => a - b)
  const verifier = config().verifierUrl
  const views: SemesterView[] = await Promise.all(
    semesters.map(async semester => {
      let status: Status | null = null
      let reported = false
      if (chainConfigured()) {
        try {
          const s = await programSemester(rec.data.program, semester)
          status = s.status
          reported = s.reports > 0 || s.openRound
        } catch {}
      }
      const courses = await Promise.all(
        rec.data.grades
          .filter(g => g.semester === semester)
          .map(async g => {
            const p = await api.proof(semester, nim, g.courseCode)
            return { ...g, link: p.ok ? gradeLink(verifier, gradePackageFromProof(p.data, g.courseName)) : null }
          }),
      )
      return { semester, status, reported, courses }
    }),
  )
  return { ok: true as const, record: rec.data, semesters: views }
}
