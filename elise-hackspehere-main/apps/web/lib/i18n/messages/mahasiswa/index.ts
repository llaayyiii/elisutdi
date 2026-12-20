// Every section of the mahasiswa area. Add a section file next to this one and list it here (docs/i18n.md).
import { mergeMessages } from '../../core.ts'
import access from './access.ts'
import area from './area.ts'
import assistant from './assistant.ts'
import cards from './cards.ts'
import diplomas from './diplomas.ts'
import grades from './grades.ts'
import holder from './holder.ts'
import home from './home.ts'
import identity from './identity.ts'
import payments from './payments.ts'
import scholarships from './scholarships.ts'
import wallet from './wallet.ts'

export default mergeMessages(area, wallet, home, grades, payments, scholarships, diplomas, cards, holder, identity, assistant, access)
