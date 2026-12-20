'use server'
// The EN/ID toggle in the top bar and on the sign-in page: changes only the language, keeps the other preferences.
import { revalidatePath } from 'next/cache'
import { readPrefs, writePrefs } from '../prefs.ts'
import { isLocale } from './core.ts'

export async function setLanguage(form: FormData) {
  const lang = form.get('lang')
  if (!isLocale(lang)) return
  await writePrefs({ ...(await readPrefs()), lang })
  revalidatePath('/', 'layout')
}
