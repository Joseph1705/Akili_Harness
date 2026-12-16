import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Chart, REFERENCE_CHART } from '../src/accounting/chart.js'
import { classifyByRules, mergeClassification } from '../src/accounting/classify.js'
import { buildEntries } from '../src/accounting/engine.js'
import { parseDossier } from '../src/accounting/parse.js'
import type { Entry } from '../src/accounting/types.js'

const TEXT = readFileSync(new URL('../../../fixtures/accounting/katanga-mars-2026.md', import.meta.url), 'utf8')
const chart = new Chart(REFERENCE_CHART)
const C = (units: number) => Math.round(units * 100)

function run(text: string) {
  const dossier = parseDossier(text)
  const classified = dossier.operations.map(op => mergeClassification(op, classifyByRules(op), null))
  return buildEntries({ dossier, classified, chart })
}

/** [journal, [account, debit, credit][]] in CDF units, for compact expectations. */
const shape = (e: Entry) => [e.journal, e.lines.map(l => [l.account, l.debit / 100, l.credit / 100])]

describe('accounting engine on the Katanga March 2026 dossier', () => {
  const result = run(TEXT)
  const of = (ref: string) => result.entries.filter(e => e.opRef === ref).map(shape)

  it('balances every entry (debit = credit) and never posts to an unknown account', () => {
    for (const e of result.entries) {
      const d = e.lines.reduce((s, l) => s + l.debit, 0)
      const c = e.lines.reduce((s, l) => s + l.credit, 0)
      expect(d, `${e.opRef} ${e.label}`).toBe(c)
      for (const l of e.lines) expect(chart.resolvable(l.account), l.account).toBe(true)
    }
  })

  it('opens the books from the opening balance, splitting assets, depreciation and stocks', () => {
    const [an] = result.entries.filter(e => e.journal === 'AN')
    expect(an!.date).toBe('2026-03-01')
    const lines = Object.fromEntries(an!.lines.map(l => [l.account, [l.debit / 100, l.credit / 100]]))
    expect(lines).toEqual({
      571: [80_000_000, 0], 521: [1_250_000_000, 0], 411: [480_000_000, 0], 331: [140_000_000, 0], 332: [70_000_000, 0],
      409: [60_000_000, 0], 2451: [1_800_000_000, 0], 241: [400_000_000, 0], 244: [200_000_000, 0],
      2845: [0, 360_000_000], 2841: [0, 40_000_000], 2844: [0, 80_000_000], 401: [0, 390_000_000], 431: [0, 100_000_000],
      442: [0, 70_000_000], 162: [0, 1_100_000_000], 101: [0, 1_800_000_000], 121: [0, 540_000_000],
    })
  })

  it('op 1: truck bought in USD, VAT on fixed assets, half paid by bank', () => {
    expect(of('1')).toEqual([
      ['AC', [['2451', 627_000_000, 0], ['4451', 100_320_000, 0], ['481', 0, 727_320_000]]],
      ['BQ', [['481', 363_660_000, 0], ['521', 0, 363_660_000]]],
    ])
    const truck = result.entries.find(e => e.opRef === '1')!.lines[0]!
    expect(truck).toMatchObject({ currency: 'USD', foreign: C(220_000), rateMicro: 2_850_000_000 })
  })

  it('ops 2, 3 and 8: stocked purchases and a maintenance service', () => {
    expect(of('2')).toEqual([['AC', [['6042', 128_250_000, 0], ['4452', 20_520_000, 0], ['401', 0, 148_770_000]]]])
    expect(of('3')).toEqual([
      ['AC', [['6044', 51_480_000, 0], ['4452', 8_236_800, 0], ['401', 0, 59_716_800]]],
      ['BQ', [['401', 17_915_040, 0], ['521', 0, 17_915_040]]],
    ])
    expect(of('8')).toEqual([
      ['AC', [['624', 92_160_000, 0], ['4454', 14_745_600, 0], ['401', 0, 106_905_600]]],
      ['BQ', [['401', 53_452_800, 0], ['521', 0, 53_452_800]]],
    ])
  })

  it('ops 4 and 10: service sales on credit', () => {
    expect(of('4')).toEqual([['VE', [['411', 597_168_000, 0], ['706', 0, 514_800_000], ['4432', 0, 82_368_000]]]])
    expect(of('10')).toEqual([['VE', [['411', 318_478_000, 0], ['706', 0, 274_550_000], ['4432', 0, 43_928_000]]]])
  })

  it('ops 5, 6, 9 and 11: bank receipts, payments, loan and charges', () => {
    expect(of('5')).toEqual([['BQ', [['521', 250_000_000, 0], ['411', 0, 250_000_000]]]])
    expect(of('6')).toEqual([['BQ', [['401', 120_000_000, 0], ['521', 0, 120_000_000]]]])
    expect(of('9')).toEqual([['BQ', [['162', 40_000_000, 0], ['671', 8_000_000, 0], ['521', 0, 48_000_000]]]])
    expect(of('11')).toEqual([['BQ', [['631', 1_200_000, 0], ['521', 0, 1_200_000]]]])
  })

  it('op 7: USD receipt with an exchange gain on a commercial receivable', () => {
    expect(of('7')).toEqual([['BQ', [['521', 230_000_000, 0], ['411', 0, 228_800_000], ['756', 0, 1_200_000]]]])
  })

  it('op 12: payroll converted at 2 900, employee and employer parts kept apart, net paid by bank', () => {
    expect(of('12')).toEqual([
      ['OD', [['661', 203_000_000, 0], ['447', 0, 13_050_000], ['431', 0, 7_250_000], ['422', 0, 182_700_000]]],
      ['OD', [['664', 24_360_000, 0], ['431', 0, 24_360_000]]],
      ['BQ', [['422', 182_700_000, 0], ['521', 0, 182_700_000]]],
    ])
  })

  it('op 13: intermittent inventory reverses the opening stock and records the closing stock', () => {
    expect(of('13')).toEqual([
      ['OD', [['6033', 210_000_000, 0], ['331', 0, 140_000_000], ['332', 0, 70_000_000]]],
      ['OD', [['331', 175_000_000, 0], ['332', 95_000_000, 0], ['6033', 0, 270_000_000]]],
    ])
  })

  it('op 14: one month of straight-line depreciation, the new truck included, rounded to the centime', () => {
    expect(of('14')).toEqual([['OD', [
      ['681', 47_116_666.66, 0], ['2845', 0, 30_000_000], ['2841', 0, 3_333_333.33], ['2844', 0, 3_333_333.33], ['2845', 0, 10_450_000],
    ]]])
  })

  it('closes the month with a VAT settlement that shows the VAT credit', () => {
    const vat = result.entries.filter(e => e.opRef === 'TVA').map(shape)
    expect(vat).toEqual([['OD', [['4432', 126_296_000, 0], ['4449', 17_526_400, 0], ['4451', 0, 100_320_000], ['4452', 0, 28_756_800], ['4454', 0, 14_745_600]]]])
  })

  it('keeps everything as proposals, gives each operation a confidence score, and lists the missing pieces', () => {
    expect(result.entries.every(e => e.status === 'proposed')).toBe(true)
    expect(result.confidence['1']!.score).toBeGreaterThanOrEqual(70)
    expect(result.anomalies.some(a => a.opRef === '5' && /pi[èe]ce/i.test(a.message))).toBe(true)
    expect(result.anomalies.some(a => a.opRef === '6' && /pi[èe]ce/i.test(a.message))).toBe(true)
  })

  it('builds the fixed-asset register', () => {
    expect(result.assets.map(a => [a.label, a.account, a.gross / 100, a.lifeYears])).toEqual([
      ['Véhicules', '2451', 1_800_000_000, 5], ['Machines et équipements', '241', 400_000_000, 10],
      ['Matériel informatique et bureau', '244', 200_000_000, 5], ['Camion — TR-001', '2451', 627_000_000, 5],
    ])
  })
})

describe('accounting engine edge cases', () => {
  it('the compta.md example: office supplies paid in cash, one purchase and one cash entry', () => {
    const r = run('Achat de fournitures de bureau pour 116 CDF TTC le 12/03/2026, TVA de 16 % applicable et récupérable, payé en espèces.')
    expect(r.entries.map(shape)).toEqual([
      ['AC', [['6055', 100, 0], ['4452', 16, 0], ['401', 0, 116]]],
      ['CA', [['401', 116, 0], ['571', 0, 116]]],
    ])
  })

  it('keeps an operation without date pending and creates no entry without an amount', () => {
    const noDate = run('Facture fournisseur F-12 : achat de pièces détachées, Montant HT : 1 000 CDF, TVA : 16 %, à crédit.')
    expect(noDate.entries.every(e => e.status === 'pending')).toBe(true)
    expect(noDate.anomalies.some(a => /date/i.test(a.message))).toBe(true)
    const noAmount = run('Facture fournisseur F-13 du 05/03/2026 : achat de pièces détachées, TVA 16 %, à crédit.')
    expect(noAmount.entries).toHaveLength(0)
    expect(noAmount.anomalies.some(a => a.level === 'error' && /montant/i.test(a.message))).toBe(true)
  })

  it('does not apply VAT when the document says the operation is exempt', () => {
    const r = run('Facture fournisseur F-14 du 05/03/2026 : achat de pièces détachées exonérées de TVA, Montant HT : 1 000 CDF, à crédit.')
    expect(r.entries[0]!.lines.map(l => l.account)).toEqual(['6044', '401'])
  })

  it('keeps a USD operation pending when no rate is given for its date', () => {
    const r = run('Facture fournisseur F-15 du 05/03/2026 : achat de carburant, Montant HT : 1 000 USD, TVA : 16 %, à crédit.')
    expect(r.entries.every(e => e.status === 'pending')).toBe(true)
    expect(r.anomalies.some(a => /taux/i.test(a.message))).toBe(true)
  })

  it('flags a potentially duplicated invoice and keeps the second one pending', () => {
    const text = `Opération 1 — 5 mars 2026 : achat de carburant\nFacture F-9 :\n* Montant HT : 1 000 CDF.\n* TVA : 16 %.\n* À crédit.\n\nOpération 2 — 6 mars 2026 : achat de carburant\nFacture F-9 :\n* Montant HT : 1 000 CDF.\n* TVA : 16 %.\n* À crédit.`
    const r = run(text)
    expect(r.anomalies.some(a => a.opRef === '2' && /doublon|dupliqu/i.test(a.message))).toBe(true)
    expect(r.entries.filter(e => e.opRef === '2').every(e => e.status === 'pending')).toBe(true)
  })
})
