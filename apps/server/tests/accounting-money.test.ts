import { describe, expect, it } from 'vitest'
import { applyPercent, convert, formatAmount, parseAmount, parseRate, splitByPercents } from '../src/accounting/money.js'

describe('accounting money', () => {
  it('reads French amounts with spaces, narrow spaces and decimal commas into centimes', () => {
    expect(parseAmount('1 250 000 000')).toBe(125_000_000_000)
    expect(parseAmount('220 000')).toBe(22_000_000)
    expect(parseAmount('3 333 333,33')).toBe(333_333_333)
    expect(parseAmount('116')).toBe(11_600)
    expect(parseAmount('1.200.000')).toBe(120_000_000)
    expect(parseAmount('abc')).toBeNull()
  })

  it('reads exchange rates as micro-units, decimals included', () => {
    expect(parseRate('2 850')).toBe(2_850_000_000)
    expect(parseRate('2 850,5')).toBe(2_850_500_000)
  })

  it('converts a foreign amount at a rate with half-up rounding to the centime', () => {
    // 220 000 USD at 2 850 CDF/USD
    expect(convert(22_000_000, parseRate('2 850')!)).toBe(62_700_000_000)
    // 0,01 USD at 2 850,5 = 28,505 CDF -> 28,51
    expect(convert(1, parseRate('2 850,5')!)).toBe(2_851)
  })

  it('applies a percentage in basis points with half-up rounding', () => {
    expect(applyPercent(62_700_000_000, 1600)).toBe(10_032_000_000)
    expect(applyPercent(5, 5000)).toBe(3)
  })

  it('splits an amount by percentages so the parts always add up exactly', () => {
    expect(splitByPercents(72_732_000_000, [5000, 5000])).toEqual([36_366_000_000, 36_366_000_000])
    expect(splitByPercents(100, [3333, 3333, 3334])).toEqual([33, 33, 34])
    const parts = splitByPercents(5_971_680_001, [3000, 7000])
    expect(parts[0]! + parts[1]!).toBe(5_971_680_001)
  })

  it('formats centimes the French way', () => {
    expect(formatAmount(94_307_216_000)).toBe('943 072 160,00')
    expect(formatAmount(-120)).toBe('-1,20')
  })
})
