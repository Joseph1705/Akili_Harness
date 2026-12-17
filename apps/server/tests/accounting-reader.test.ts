/**
 * The reading model's answer is checked against the text before use: what it computed or invented is rejected.
 * The model's answer here is a fixed fake, like a good model would give plus two classic mistakes.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Chart, REFERENCE_CHART } from '../src/accounting/chart.js'
import { classifyAllByRules, mergeClassification } from '../src/accounting/classify.js'
import { buildEntries } from '../src/accounting/engine.js'
import { parseDossier } from '../src/accounting/parse.js'
import { checkedReading, mergeReadings, SourceCheck } from '../src/accounting/reader.js'
import type { Entry } from '../src/accounting/types.js'

const C = (units: number) => Math.round(units * 100)
const shape = (e: Entry) => [e.journal, e.lines.map(l => [l.account, l.debit / 100, l.credit / 100])]

const NARRATIVE = `Kivu Fresh SARL — juin 2026. Monnaie de tenue des comptes : CDF.
Le 3 juin 2026, la société achète des marchandises à Bralima Distribution SA pour 2 000 000 CDF HT avec une TVA de 16 %, payées par virement. Le 9 juin 2026, elle vend une partie des marchandises à Hôtel Lac SA pour 3 000 000 CDF HT, TVA 16 %, à crédit. Le 20 juin, le client paie 3 480 000 CDF par virement.`

/** What a good reading model returns — plus a computed TTC and an invented piece number, which must be rejected. */
const MODEL_ANSWER = {
  company: 'Kivu Fresh SARL', period: '2026-06', accounting_currency: 'CDF', vat_rate_percent: null, inventory_method: null,
  opening_balance: [], fixed_assets: [], opening_stocks: [], exchange_rates: [],
  operations: [
    { text: 'la société achète des marchandises à Bralima Distribution SA pour 2 000 000 CDF HT avec une TVA de 16 %, payées par virement', title: 'Achat de marchandises', date: '2026-06-03', piece: 'FA-001', counterparty: 'Bralima Distribution SA', currency: 'CDF', amount_excl_tax: '2 000 000', amount_incl_tax: '2 320 000', amount: null, vat_rate_percent: '16', settlements: [{ mode: 'banque', percent: '100' }], means: 'banque' },
    { text: 'elle vend une partie des marchandises à Hôtel Lac SA pour 3 000 000 CDF HT, TVA 16 %, à crédit', title: 'Vente de marchandises à crédit', date: '2026-06-09', counterparty: 'Hôtel Lac SA', currency: 'CDF', amount_excl_tax: '3000000', amount_incl_tax: null, amount: null, vat_rate_percent: '16', settlements: [{ mode: 'credit', percent: '100' }] },
    { text: 'Le 20 juin, le client paie 3 480 000 CDF par virement', title: 'Encaissement client', date: '2026-06-20', currency: 'CDF', amount_excl_tax: null, amount_incl_tax: null, amount: '3 480 000', means: 'banque' },
  ],
}

describe('checking a model reading against the text', () => {
  it('accepts numbers written in the text in any spacing, and rejects computed or invented ones', () => {
    const check = new SourceCheck('Prix : 220 000 USD, TVA 16 %, le 02/04/2026, ou le 3 juin.')
    expect(check.amount('prix', '220000')).toBe(22_000_000)
    expect(check.amount('ttc', '255 200')).toBeNull()
    expect(check.percent('tva', '16')).toBe(1600)
    expect(check.date('date', '2026-04-02')).toBe('2026-04-02')
    expect(check.date('date', '2026-06-03')).toBe('2026-06-03')
    expect(check.date('date', '2026-04-05')).toBeNull()
    expect(check.rejected).toHaveLength(2)
  })

  it('uses the model to split a narrative the code reads as one block, keeping only verified values', () => {
    const parsed = parseDossier(NARRATIVE)
    expect(parsed.structure).toBe('single')
    const { dossier: model, check } = checkedReading(MODEL_ANSWER, NARRATIVE, 'CDF')
    const { dossier, report } = mergeReadings(parsed, model, check.rejected)
    expect(report.modelOperations).toBe(true)
    expect(dossier.operations).toHaveLength(3)
    // The computed TTC and the invented piece number never reach the engine.
    expect(dossier.operations[0]!.amounts.ttc).toBeUndefined()
    expect(dossier.operations[0]!.piece).toBeNull()
    expect(report.rejected).toEqual(expect.arrayContaining([expect.stringContaining('2 320 000'), expect.stringContaining('FA-001')]))
    expect(dossier.operations.map(o => o.date)).toEqual(['2026-06-03', '2026-06-09', '2026-06-20'])

    const chart = new Chart(REFERENCE_CHART)
    const rules = classifyAllByRules(dossier.operations)
    const engine = buildEntries({ dossier, classified: dossier.operations.map(op => mergeClassification(op, rules.get(op.ref)!, null)), chart })
    expect(engine.entries.filter(e => e.opRef !== 'TVA').map(shape)).toEqual([
      ['AC', [['601', 2_000_000, 0], ['4452', 320_000, 0], ['401', 0, 2_320_000]]], ['BQ', [['401', 2_320_000, 0], ['521', 0, 2_320_000]]],
      ['VE', [['411', 3_480_000, 0], ['701', 0, 3_000_000], ['4431', 0, 480_000]]],
      ['BQ', [['521', 3_480_000, 0], ['411', 0, 3_480_000]]],
    ])
    expect(engine.entries.every(e => e.lines.reduce((s, l) => s + l.debit - l.credit, 0) === 0)).toBe(true)
    void C
  })

  it("keeps the code's reading when both read a value, fills only what the code missed, and reports disagreements", () => {
    const text = `Opération 1 — achat de carburant le 05/03/2026\nFacture F-1 : Montant HT : 1 000 CDF, TVA : 16 %, à crédit, chez Station Kenya Lubumbashi.\n\nOpération 2 — frais bancaires\nLe relevé du 06/03/2026 indique des frais de 500 CDF, sans TVA.`
    const parsed = parseDossier(text)
    // The code finds no supplier name without a legal form (SARL, SA…).
    expect(parsed.operations[0]!.counterparty).toBeNull()
    const answer = { ...MODEL_ANSWER, company: null, period: null, operations: [
      { text: 'achat de carburant le 05/03/2026', title: 'Achat', date: '2026-03-05', counterparty: 'Station Kenya Lubumbashi', currency: 'CDF', amount_excl_tax: '1 000', amount_incl_tax: null, amount: null },
      { text: 'Le relevé du 06/03/2026 indique des frais de 500 CDF, sans TVA', title: 'Frais', date: '2026-03-06', currency: 'CDF', amount_excl_tax: null, amount_incl_tax: null, amount: '16' },
    ] }
    const { dossier: model, check } = checkedReading(answer, text, 'CDF')
    const { dossier, report } = mergeReadings(parsed, model, check.rejected)
    expect(dossier.operations[0]!.counterparty).toBe('Station Kenya Lubumbashi')
    expect(dossier.operations[0]!.filledByModel).toEqual(['tiers'])
    expect(dossier.operations[1]!.amounts.main).toEqual({ cents: 50_000, currency: 'CDF' })
    expect(report.divergences.some(d => d.includes('Op. 2'))).toBe(true)
  })
})

describe('when the reading model is worth asking', () => {
  const read = (name: string) => readFileSync(new URL(`../../../fixtures/accounting/${name}`, import.meta.url), 'utf8')

  it('skips it when the code read everything, and asks it for a narrative or missing values', async () => {
    const { readerReason } = await import('../src/accounting/reader.js')
    expect(readerReason(parseDossier(read('katanga-mars-2026.md')), read('katanga-mars-2026.md'))).toBeNull()
    expect(readerReason(parseDossier(read('stk-kasai-mai-2026.md')), read('stk-kasai-mai-2026.md'))).toBeNull()
    expect(readerReason(parseDossier(NARRATIVE), NARRATIVE)).toMatch(/découper/)
    const noDate = 'Opération 1 — achat de carburant\nFacture F-1 : Montant HT : 1 000 CDF, TVA : 16 %, à crédit.\n\nOpération 2 — frais du 06/03/2026\nFrais bancaires de 500 CDF.'
    expect(readerReason(parseDossier(noDate), noDate)).toMatch(/date/)
  })
})

describe('a piece number filled by the model', () => {
  it('is not taken when it is the invoice being settled or another operation’s piece (no false duplicate)', () => {
    const text = readFileSync(new URL('../../../fixtures/accounting/katanga-mars-2026.md', import.meta.url), 'utf8')
    const parsed = parseDossier(text)
    expect(parsed.operations[6]!.piece).toBeNull()
    const answer = { operations: parsed.operations.map(o => ({ text: '', title: o.title, date: o.date, currency: 'CDF', amount_excl_tax: null, amount_incl_tax: null, amount: null, ...(o.ref === '7' ? { piece: 'FAC-026' } : {}) })) }
    const { dossier: model, check } = checkedReading(answer, text, 'CDF')
    const { dossier } = mergeReadings(parsed, model, check.rejected)
    expect(dossier.operations[6]!.piece).toBeNull()
    const chart = new Chart(REFERENCE_CHART)
    const rules = classifyAllByRules(dossier.operations)
    const engine = buildEntries({ dossier, classified: dossier.operations.map(op => mergeClassification(op, rules.get(op.ref)!, null)), chart })
    expect(engine.entries.filter(e => e.status === 'pending')).toEqual([])
  })
})
