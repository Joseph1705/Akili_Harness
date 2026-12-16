/**
 * Money for the accounting engine (rule 6: the code computes, never the model).
 * Every amount is an integer number of centimes of its currency; rates are integers in micro-units
 * (1 USD = 2 850 CDF -> 2 850 000 000). Products go through BigInt, then round half-up to the centime.
 * Largest amounts handled: about 9e13 currency units, far above any ledger here.
 */

export type Cents = number

const SPACES = /[\s  ']/g

/** Reads "1 250 000 000", "3 333 333,33", "1.200.000" or "116" into a decimal string, or null. */
function normalizeNumber(text: string): string | null {
  let t = text.trim().replace(SPACES, '')
  if (!t) return null
  const negative = t.startsWith('-')
  if (negative) t = t.slice(1)
  // Dots followed by groups of exactly three digits are thousands separators ("1.200.000").
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '')
  t = t.replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(t)) return null
  return negative ? `-${t}` : t
}

/** Scales a decimal string by 10^digits, rounding half-up beyond those digits. */
function scaled(decimal: string, digits: number): number {
  const negative = decimal.startsWith('-')
  const [int, frac = ''] = (negative ? decimal.slice(1) : decimal).split('.')
  const kept = (frac + '0'.repeat(digits)).slice(0, digits)
  let value = BigInt(int! + kept)
  if ((frac[digits] ?? '0') >= '5') value += 1n
  const n = Number(value)
  return negative ? -n : n
}

/** A French amount to centimes, or null when the text is not an amount. */
export function parseAmount(text: string): Cents | null {
  const d = normalizeNumber(text)
  return d === null ? null : scaled(d, 2)
}

/** An exchange rate ("2 850", "2 850,5") to micro-units, or null. */
export function parseRate(text: string): number | null {
  const d = normalizeNumber(text)
  if (d === null || d.startsWith('-')) return null
  const r = scaled(d, 6)
  return r > 0 ? r : null
}

/** A percentage ("16", "16,5") to basis points (1600), or null. */
export function parsePercent(text: string): number | null {
  const d = normalizeNumber(text)
  if (d === null || d.startsWith('-')) return null
  const bp = scaled(d, 2)
  return bp <= 10_000 ? bp : null
}

function divRoundHalfUp(numerator: bigint, denominator: bigint): number {
  const negative = numerator < 0n
  const n = negative ? -numerator : numerator
  const q = (n * 2n + denominator) / (denominator * 2n)
  return Number(negative ? -q : q)
}

/** Foreign centimes times a rate (micro-units) = accounting-currency centimes. */
export function convert(foreign: Cents, rateMicro: number): Cents {
  return divRoundHalfUp(BigInt(foreign) * BigInt(rateMicro), 1_000_000n)
}

/** An amount times a percentage in basis points. */
export function applyPercent(amount: Cents, bp: number): Cents {
  return divRoundHalfUp(BigInt(amount) * BigInt(bp), 10_000n)
}

/** An amount divided by an integer (monthly depreciation…), half-up. */
export function divide(amount: Cents, by: number): Cents {
  return divRoundHalfUp(BigInt(amount), BigInt(by))
}

/** Splits an amount by percentages (basis points summing to 10 000): the last part takes the rounding remainder. */
export function splitByPercents(amount: Cents, bps: number[]): Cents[] {
  const parts: Cents[] = []
  let used = 0
  bps.forEach((bp, i) => {
    const part = i === bps.length - 1 ? amount - used : applyPercent(amount, bp)
    parts.push(part)
    used += part
  })
  return parts
}

/** 94307216000 -> "943 072 160,00". */
export function formatAmount(cents: Cents): string {
  const negative = cents < 0
  const abs = Math.abs(cents)
  const int = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return `${negative ? '-' : ''}${int},${String(abs % 100).padStart(2, '0')}`
}

/** 2 850 000 000 -> "2 850" ; 2 850 500 000 -> "2 850,5". */
export function formatRate(rateMicro: number): string {
  const int = Math.floor(rateMicro / 1_000_000).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  const frac = String(rateMicro % 1_000_000).padStart(6, '0').replace(/0+$/, '')
  return frac ? `${int},${frac}` : int
}

/** 1600 -> "16 %". */
export function formatPercent(bp: number): string {
  return `${(bp / 100).toString().replace('.', ',')} %`
}
