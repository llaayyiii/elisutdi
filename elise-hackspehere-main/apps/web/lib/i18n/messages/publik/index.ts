// Every section of the publik area. Add a section file next to this one and list it here (docs/i18n.md).
import { mergeMessages } from '../../core.ts'
import area from './area.ts'
import landing from './landing.ts'
import landingSections from './landing-sections.ts'
import transparency from './transparency.ts'

export default mergeMessages(area, landing, landingSections, transparency)
