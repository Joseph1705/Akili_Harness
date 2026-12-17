/**
 * Two exercises written in other styles than test.md (dated lines, a table of operations, opening balances as a list
 * or a table without "PARTIE" headings). Rules only: no model, every figure computed by hand beforehand.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Chart, REFERENCE_CHART } from '../src/accounting/chart.js'
import { classifyAllByRules, mergeClassification } from '../src/accounting/classify.js'
import { buildEntries } from '../src/accounting/engine.js'
import { buildBooks } from '../src/accounting/ledger.js'
import { parseDossier } from '../src/accounting/parse.js'
import type { Entry } from '../src/accounting/types.js'

const chart = new Chart(REFERENCE_CHART)
const C = (units: number) => Math.round(units * 100)
const fixture = (name: string) => readFileSync(new URL(`../../../fixtures/accounting/${name}`, import.meta.url), 'utf8')
const shape = (e: Entry) => [e.journal, e.lines.map(l => [l.account, l.debit / 100, l.credit / 100])]

function run(text: string) {
  const dossier = parseDossier(text)
  const rules = classifyAllByRules(dossier.operations)
  const classified = dossier.operations.map(op => mergeClassification(op, rules.get(op.ref)!, null))
  const engine = buildEntries({ dossier, classified, chart })
  return { dossier, classified, engine, books: buildBooks(engine, chart) }
}

describe('exercise 2 — Boutique Lumière, April 2026 (dated lines, list opening balance)', () => {
  const { dossier, classified, engine, books } = run(fixture('boutique-lumiere-avril-2026.md'))
  const of = (ref: string) => engine.entries.filter(e => e.opRef === ref).map(shape)
  const closing = (a: string) => books.ledger.find(x => x.account === a)?.closing ?? 0

  it('reads the heading, the list opening balance and the rate written in a sentence', () => {
    expect(dossier.company).toBe('BOUTIQUE LUMIÈRE SARL')
    expect(dossier.period).toEqual({ year: 2026, month: 4 })
    expect(dossier.opening.map(o => o.label)).toEqual(['Caisse', 'Banque', 'Stock de marchandises', 'Capital social', 'Fournisseurs', 'État, TVA due'])
    expect(dossier.rates).toEqual([{ date: '2026-04-15', currency: 'USD', rateMicro: 2_900_000_000 }])
    expect(dossier.operations.map(o => o.date)).toEqual(['2026-04-02', '2026-04-04', '2026-04-08', '2026-04-10', '2026-04-12', '2026-04-15', '2026-04-20', '2026-04-25', '2026-04-30'])
  })

  it('classifies the nine operations, including the new kinds', () => {
    expect(classified.map(c => c.type)).toEqual([
      'apport_capital', 'achat_stock', 'vente', 'virement_interne', 'achat_service', 'vente', 'emprunt_obtenu', 'reglement_etat_social', 'inventaire',
    ])
  })

  it('posts every operation as computed by hand', () => {
    const an = Object.fromEntries(engine.entries.find(e => e.journal === 'AN')!.lines.map(l => [l.account, [l.debit / 100, l.credit / 100]]))
    expect(an).toEqual({ 571: [5_000_000, 0], 521: [40_000_000, 0], 311: [30_000_000, 0], 101: [0, 70_000_000], 401: [0, 3_500_000], 4441: [0, 1_500_000] })
    expect(of('1')).toEqual([['BQ', [['521', 20_000_000, 0], ['101', 0, 20_000_000]]]])
    expect(of('2')).toEqual([['AC', [['601', 10_000_000, 0], ['4452', 1_600_000, 0], ['401', 0, 11_600_000]]], ['BQ', [['401', 11_600_000, 0], ['521', 0, 11_600_000]]]])
    expect(of('3')).toEqual([['VE', [['411', 6_960_000, 0], ['701', 0, 6_000_000], ['4431', 0, 960_000]]], ['CA', [['571', 6_960_000, 0], ['411', 0, 6_960_000]]]])
    expect(of('4')).toEqual([['BQ', [['585', 3_000_000, 0], ['521', 0, 3_000_000]]], ['CA', [['571', 3_000_000, 0], ['585', 0, 3_000_000]]]])
    expect(of('5')).toEqual([['AC', [['622', 2_000_000, 0], ['4454', 320_000, 0], ['401', 0, 2_320_000]]], ['BQ', [['401', 2_320_000, 0], ['521', 0, 2_320_000]]]])
    expect(of('6')).toEqual([['VE', [['411', 13_456_000, 0], ['701', 0, 11_600_000], ['4431', 0, 1_856_000]]]])
    expect(of('7')).toEqual([['BQ', [['521', 15_000_000, 0], ['162', 0, 15_000_000]]]])
    expect(of('8')).toEqual([['BQ', [['4441', 1_500_000, 0], ['521', 0, 1_500_000]]]])
    expect(of('9')).toEqual([['OD', [['6031', 30_000_000, 0], ['311', 0, 30_000_000]]], ['OD', [['311', 28_000_000, 0], ['6031', 0, 28_000_000]]]])
    expect(of('TVA')).toEqual([['OD', [['4431', 2_816_000, 0], ['4452', 0, 1_600_000], ['4454', 0, 320_000], ['4441', 0, 896_000]]]])
  })

  it('gives the expected books', () => {
    expect(books.trialBalance.balanced).toBe(true)
    expect(closing('521')).toBe(C(56_580_000))
    expect(closing('571')).toBe(C(14_960_000))
    expect(closing('585')).toBe(0)
    expect(closing('411')).toBe(C(13_456_000))
    expect(closing('4441')).toBe(-C(896_000))
    expect(books.income.result).toBe(C(3_600_000))
    expect(books.balanceSheet.totalAssets).toBe(C(112_996_000))
    expect(books.balanceSheet.totalLiabilities).toBe(C(112_996_000))
    expect(engine.anomalies.filter(a => a.level === 'error')).toEqual([])
  })
})

describe('exercise 3 — Services Techniques Kasaï, May 2026 (table of operations)', () => {
  const { dossier, classified, engine, books } = run(fixture('stk-kasai-mai-2026.md'))
  const of = (ref: string) => engine.entries.filter(e => e.opRef === ref).map(shape)
  const closing = (a: string) => books.ledger.find(x => x.account === a)?.closing ?? 0

  it('reads the rates written on one line, the tabled opening balance and the table of operations', () => {
    expect(dossier.company).toBe('SERVICES TECHNIQUES KASAÏ SARL')
    expect(dossier.period).toEqual({ year: 2026, month: 5 })
    expect(dossier.rates.map(r => [r.date, r.rateMicro / 1e6])).toEqual([['2026-05-05', 2920], ['2026-05-12', 2925], ['2026-05-20', 2930], ['2026-05-28', 2940]])
    expect(dossier.opening).toHaveLength(9)
    expect(dossier.assets).toEqual([{ label: 'Matériel informatique', gross: C(18_000_000), depreciation: C(6_000_000), lifeYears: 3 }])
    expect(dossier.operations.map(o => [o.ref, o.date, o.piece])).toEqual([
      ['1', '2026-05-05', 'FV-501'], ['2', '2026-05-08', 'FA-77'], ['3', '2026-05-12', 'RB-12'], ['4', '2026-05-15', 'FA-81'], ['5', '2026-05-20', 'FV-502'],
      ['6', '2026-05-25', 'BQ-05'], ['7', '2026-05-28', 'PAIE-05'], ['8', '2026-05-28', 'BQ-28'], ['9', '2026-05-31', 'OD-31'],
    ])
  })

  it('classifies the payment of FV-501 from the invoice it settles', () => {
    expect(classified.map(c => c.type)).toEqual([
      'vente', 'achat_stock', 'encaissement_client', 'achat_service', 'vente', 'reglement_etat_social', 'paie', 'frais_bancaires', 'amortissements',
    ])
  })

  it('posts every operation as computed by hand', () => {
    expect(of('1')).toEqual([['VE', [['411', 27_097_600, 0], ['706', 0, 23_360_000], ['4432', 0, 3_737_600]]]])
    expect(of('2')).toEqual([['AC', [['6055', 250_000, 0], ['4452', 40_000, 0], ['401', 0, 290_000]]], ['CA', [['401', 290_000, 0], ['571', 0, 290_000]]]])
    expect(of('3')).toEqual([['BQ', [['521', 27_144_000, 0], ['411', 0, 27_097_600], ['756', 0, 46_400]]]])
    expect(of('4')).toEqual([['AC', [['632', 1_200_000, 0], ['4454', 192_000, 0], ['401', 0, 1_392_000]]]])
    expect(of('5')).toEqual([['VE', [['411', 16_994_000, 0], ['706', 0, 14_650_000], ['4432', 0, 2_344_000]]], ['BQ', [['521', 6_797_600, 0], ['411', 0, 6_797_600]]]])
    expect(of('6')).toEqual([['BQ', [['431', 2_400_000, 0], ['521', 0, 2_400_000]]]])
    expect(of('7')).toEqual([
      ['OD', [['661', 8_820_000, 0], ['447', 0, 882_000], ['431', 0, 308_700], ['422', 0, 7_629_300]]],
      ['OD', [['664', 1_146_600, 0], ['431', 0, 1_146_600]]],
      ['BQ', [['422', 7_629_300, 0], ['521', 0, 7_629_300]]],
    ])
    expect(of('8')).toEqual([['BQ', [['631', 85_000, 0], ['521', 0, 85_000]]]])
    expect(of('9')).toEqual([['OD', [['681', 500_000, 0], ['2844', 0, 500_000]]]])
    expect(of('TVA')).toEqual([['OD', [['4432', 6_081_600, 0], ['4452', 0, 40_000], ['4454', 0, 192_000], ['4441', 0, 5_849_600]]]])
  })

  it('gives the expected books', () => {
    expect(books.trialBalance.balanced).toBe(true)
    expect(closing('521')).toBe(C(83_827_300))
    expect(closing('571')).toBe(C(1_210_000))
    expect(closing('411')).toBe(C(35_196_400))
    expect(closing('401')).toBe(-C(8_992_000))
    expect(closing('431')).toBe(-C(1_455_300))
    expect(books.income.result).toBe(C(26_054_800))
    expect(books.balanceSheet.totalAssets).toBe(C(131_733_700))
    expect(books.balanceSheet.totalLiabilities).toBe(C(131_733_700))
    expect(engine.anomalies.filter(a => a.level === 'error')).toEqual([])
  })
})
