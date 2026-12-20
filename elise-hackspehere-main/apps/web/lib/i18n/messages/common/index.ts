// Every section of the common area (root: reaches client components everywhere).
import { mergeMessages } from '../../core.ts'
import base from './base.ts'
import cards from './cards.ts'
import objections from './objections.ts'
import payments from './payments.ts'

export default mergeMessages(base, payments, cards, objections)
