import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Chart, REFERENCE_CHART } from '../src/accounting/chart.js'
import { classifyByRules, mergeClassification } from '../src/accounting/classify.js'
import { buildEntries } from '../src/accounting/engine.js'
import { buildBooks } from '../src/accounting/ledger.js'
import { parseDossier } from '../src/accounting/parse.js'

const TEXT = readFileSync(new URL('../../../fixtures/accounting/katanga-mars-2026.md', import.meta.url), 'utf8')
const chart = new Chart(REFERENCE_CHART)
const C = (units: number) => Math.round(units * 100)

describe('books of the Katanga March 2026 dossier', () => {
  const dossier = parseDossier(TEXT)
  const engine = buildEntries({ dossier, classified: dossier.operations.map(op => mergeClassification(op, classifyByRules(op), null)), chart })
  const books = buildBooks(engine, chart)
  const closing = (account: string) => books.ledger.find(a => a.account === account)!.closing

  it('produces a balanced trial balance after inventory', () => {
    expect(books.trialBalance.balanced).toBe(true)
    const t = books.trialBalance.totals
    expect(t.closingDebit).toBe(t.closingCredit)
    expect(t.debit).toBe(t.credit)
  })

  it('gives the expected closing balances (debit positive, credit negative)', () => {
    expect(closing('521')).toBe(C(943_072_160))
    expect(closing('571')).toBe(C(80_000_000))
    expect(closing('411')).toBe(C(916_846_000))
    expect(closing('401')).toBe(-C(514_024_560))
    expect(closing('481')).toBe(-C(363_660_000))
    expect(closing('431')).toBe(-C(131_610_000))
    expect(closing('447')).toBe(-C(13_050_000))
    expect(closing('422')).toBe(0)
    expect(closing('162')).toBe(-C(1_060_000_000))
    expect(closing('2451')).toBe(C(2_427_000_000))
    expect(closing('2845')).toBe(-C(400_450_000))
    expect(closing('331')).toBe(C(175_000_000))
    expect(closing('332')).toBe(C(95_000_000))
    expect(closing('4449')).toBe(C(17_526_400))
  })

  it('keeps the opening balance apart from the month in the general ledger', () => {
    const bank = books.ledger.find(a => a.account === '521')!
    expect(bank.opening).toBe(C(1_250_000_000))
    expect(bank.debit).toBe(C(480_000_000))
    expect(bank.lines.every(l => l.journal !== 'AN')).toBe(true)
  })

  it('computes the VAT table: collected, deductible on purchases and on fixed assets, VAT credit', () => {
    expect(books.vat.totals).toEqual({ collected: C(126_296_000), deductiblePurchases: C(43_502_400), deductibleAssets: C(100_320_000), net: -C(17_526_400) })
    expect(books.vat.collected.map(r => r.piece)).toEqual(['FAC-026', 'FAC-041'])
  })

  it('computes the income statement down to the result before tax', () => {
    const line = (code: string) => books.income.lines.find(l => l.code === code)!.amount
    expect(line('XB')).toBe(C(789_350_000))
    expect(line('RE')).toBe(C(179_730_000))
    expect(line('RF')).toBe(-C(60_000_000))
    expect(line('RH')).toBe(C(93_360_000))
    expect(line('RK')).toBe(C(227_360_000))
    expect(line('RL')).toBe(C(47_116_666.66))
    expect(line('XF')).toBe(-C(8_000_000))
    expect(books.income.result).toBe(C(294_983_333.34))
  })

  it('draws a balance sheet whose two sides are equal', () => {
    expect(books.balanceSheet.totalAssets).toBe(C(4_787_327_893.34))
    expect(books.balanceSheet.totalLiabilities).toBe(C(4_787_327_893.34))
  })

  it('draws the cash-flow statement from the bank and cash movements', () => {
    expect(books.cashFlow).toMatchObject({ opening: C(1_330_000_000), operating: C(96_732_160), investing: -C(363_660_000), financing: -C(40_000_000), closing: C(1_023_072_160) })
  })

  it('reports stocks, fixed assets and payroll', () => {
    expect(books.stocks.map(s => [s.label, s.opening / 100, s.purchases / 100, s.closing! / 100, s.consumption / 100])).toEqual([
      ['Carburant', 140_000_000, 128_250_000, 175_000_000, 93_250_000],
      ['Pièces détachées', 70_000_000, 51_480_000, 95_000_000, 26_480_000],
    ])
    const truck = books.assets.find(a => a.label.startsWith('Camion'))!
    expect([truck.dotation, truck.cumulative, truck.netBookValue]).toEqual([C(10_450_000), C(10_450_000), C(616_550_000)])
    expect(books.payroll).toMatchObject({ gross: C(203_000_000), net: C(182_700_000), employerSocial: C(24_360_000) })
  })

  it('flags latent exchange differences on open USD receivables at the closing rate', () => {
    const latent = books.controls.filter(c => /latent/i.test(c.message))
    expect(latent.length).toBeGreaterThan(0)
    expect(latent.some(c => c.message.includes('FAC-026'))).toBe(true)
  })

  it('computes the dashboard figures from the entries, never from the model', () => {
    expect(books.kpis).toMatchObject({
      revenue: C(789_350_000), result: C(294_983_333.34), cash: C(1_023_072_160), receivables: C(916_846_000),
      payables: C(877_684_560), vatCollected: C(126_296_000), vatDeductible: C(143_822_400),
    })
  })
})
