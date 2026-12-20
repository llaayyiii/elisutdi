// Every section of the pemerintah area. Add a section file next to this one and list it here (docs/i18n.md).
import { mergeMessages } from '../../core.ts'
import api from './api.ts'
import area from './area.ts'
import ask from './ask.ts'
import council from './council.ts'
import funds from './funds.ts'
import governance from './governance.ts'
import home from './home.ts'
import identity from './identity.ts'
import payments from './payments.ts'
import programs from './programs.ts'
import queue from './queue.ts'
import remediation from './remediation.ts'
import scan from './scan.ts'
import security from './security.ts'
import status from './status.ts'

export default mergeMessages(
  area,
  api,
  ask,
  council,
  funds,
  governance,
  home,
  identity,
  payments,
  programs,
  queue,
  remediation,
  scan,
  security,
  status,
)
