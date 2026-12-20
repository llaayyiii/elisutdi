// The decoders throw Indonesian messages (services and older callers match on them). A page that shows one to a reader
// in English passes it through credentialErrorText: every message the decoders and the browser helpers can throw has an
// English version here; anything else comes back unchanged.
import type { Locale } from './labels.ts'

const EN: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^Bukan bukti nilai ELISE, atau terpotong saat disalin$/, () => 'Not an ELISE grade proof, or it was cut off when copied'],
  [/^Bukan bukti nilai ELISE$/, () => 'Not an ELISE grade proof'],
  [/^Versi bukti nilai tidak dikenal: (.*)$/, m => `Unknown grade proof version: ${m[1]}`],
  [/^Bukti nilai tidak lengkap$/, () => 'The grade proof is incomplete'],
  [/^Bukan paket KTM ELISE, atau terpotong saat disalin$/, () => 'Not an ELISE student card link, or it was cut off when copied'],
  [/^Bukan paket KTM ELISE$/, () => 'Not an ELISE student card link'],
  [/^Versi paket KTM tidak dikenal: (.*)$/, m => `Unknown student card link version: ${m[1]}`],
  [/^Paket KTM tidak lengkap$/, () => 'The student card link is incomplete'],
  [/^Bukan kwitansi ELISE, atau terpotong saat disalin$/, () => 'Not an ELISE receipt, or it was cut off when copied'],
  [/^Bukan kwitansi ELISE$/, () => 'Not an ELISE receipt'],
  [/^Versi kwitansi tidak dikenal: (.*)$/, m => `Unknown receipt version: ${m[1]}`],
  [/^Kwitansi tidak lengkap$/, () => 'The receipt is incomplete'],
  [/^Bukan paket ijazah ELISE, atau terpotong saat disalin$/, () => 'Not an ELISE diploma link, or it was cut off when copied'],
  [/^Versi paket ijazah tidak dikenal: (.*)$/, m => `Unknown diploma link version: ${m[1]}`],
  [/^Paket ijazah tidak lengkap$/, () => 'The diploma link is incomplete'],
  [/^Bukan kode permintaan pemegang ELISE$/, () => 'Not an ELISE holder request code'],
  [/^Kode permintaan pemegang terpotong atau rusak$/, () => 'The holder request code is cut off or damaged'],
  [/^Bukan kode jawaban pemegang ELISE$/, () => 'Not an ELISE holder answer code'],
  [/^Kode jawaban pemegang terpotong atau rusak$/, () => 'The holder answer code is cut off or damaged'],
  [/^Kode pemegang tidak valid: (.*)$/, m => `Invalid holder code: ${m[1]}`],
  [/^Kode jawaban tidak valid: (.*)$/, m => `Invalid answer code: ${m[1]}`],
  [/^WebCrypto tidak tersedia \(halaman harus dibuka lewat HTTPS\)$/, () => 'WebCrypto is not available (open this page over HTTPS)'],
]

/** A decoder's message in `locale`. */
export function credentialErrorText(message: string, locale: Locale): string {
  if (locale !== 'en') return message
  for (const [re, en] of EN) {
    const m = re.exec(message)
    if (m) return en(m)
  }
  return message
}
