// The CSV template for the grade import: header and two example rows. Campus staff only.
import { currentUser } from '@/lib/auth'
import { GRADE_CSV_TEMPLATE } from '@/lib/grade-import'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'

export async function GET() {
  const user = await currentUser()
  const t = await getT()
  if (!user || !can(user, 'campus.read')) return new Response(t('kampus.grades.template.notFound'), { status: 404 })
  return new Response(`﻿${GRADE_CSV_TEMPLATE}`, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${t('kampus.grades.template.fileName')}"`,
      'cache-control': 'no-store',
    },
  })
}
