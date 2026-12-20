// Every section of the documents area (root: reaches client components everywhere).
import { mergeMessages } from '../../core.ts'
import area from './area.ts'
import card from './card.ts'
import check from './check.ts'
import diploma from './diploma.ts'
import kwitansi from './kwitansi.ts'
import reports from './reports.ts'

export default mergeMessages(area, check, diploma, card, kwitansi, reports)
