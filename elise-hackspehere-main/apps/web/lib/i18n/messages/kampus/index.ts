// Every section of the kampus area. Add a section file next to this one and list it here (docs/i18n.md).
import { mergeMessages } from '../../core.ts'
import actions from './actions.ts'
import area from './area.ts'
import cards from './cards.ts'
import diplomas from './diplomas.ts'
import documents from './documents.ts'
import grades from './grades.ts'
import graduation from './graduation.ts'
import home from './home.ts'
import objections from './objections.ts'
import payments from './payments.ts'
import reporting from './reporting.ts'
import scholarships from './scholarships.ts'
import staff from './staff.ts'

export default mergeMessages(
  area,
  home,
  grades,
  reporting,
  graduation,
  actions,
  diplomas,
  cards,
  documents,
  objections,
  payments,
  staff,
  scholarships,
)
