// Indonesian number notation for every score and GPA the portal and the verifier show: comma decimal, two places
// ("3,20", "78,00"). One formatter, so the same value never reads "3.20" in one app and "3,20" in the other.

const TWO = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** 3.2 or "3.20" → "3,20"; anything that is not a number comes back as given. */
export function decimalId(value: number | string): string {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) && !(typeof value === 'string' && value.trim() === '') ? TWO.format(n) : String(value)
}

/** On-chain scores are ×100 integers: 7600 → "76,00". */
export const scoreX100Id = (x100: number) => decimalId(x100 / 100)
