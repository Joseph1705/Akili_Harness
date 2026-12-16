import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { looksLikeAccounting, parseDossier } from '../src/accounting/parse.js'

const TEXT = readFileSync(new URL('../../../fixtures/accounting/katanga-mars-2026.md', import.meta.url), 'utf8')
const M = (units: number) => units * 100

describe('reading an accounting dossier', () => {
  const d = parseDossier(TEXT)
  const op = (ref: string) => d.operations.find(o => o.ref === ref)!

  it('recognises accounting text and leaves small talk alone', () => {
    expect(looksLikeAccounting(TEXT)).toBe(true)
    expect(looksLikeAccounting('Bonjour, comment ça va ?')).toBe(false)
    expect(looksLikeAccounting('Achat de fournitures de bureau pour 116 USD TTC payé en espèces')).toBe(true)
  })

  it('reads the heading: company, period, currency, VAT rate, inventory method', () => {
    expect(d.company).toBe('KATANGA MINING LOGISTICS SA')
    expect(d.period).toEqual({ year: 2026, month: 3 })
    expect(d.currency).toBe('CDF')
    expect(d.vatBp).toBe(1600)
    expect(d.inventoryMethod).toBe('intermittent')
  })

  it('reads the opening balance with its sides and total', () => {
    expect(d.opening).toHaveLength(13)
    expect(d.opening[0]).toEqual({ label: 'Caisse', debit: M(80_000_000), credit: null })
    expect(d.opening.find(l => l.label === 'Amortissements cumulés')).toEqual({ label: 'Amortissements cumulés', debit: null, credit: M(480_000_000) })
    expect(d.openingTotal).toEqual({ debit: M(4_480_000_000), credit: M(4_480_000_000) })
  })

  it('reads the fixed-asset and opening-stock details', () => {
    expect(d.assets).toEqual([
      { label: 'Véhicules', gross: M(1_800_000_000), depreciation: M(360_000_000), lifeYears: 5 },
      { label: 'Machines et équipements', gross: M(400_000_000), depreciation: M(40_000_000), lifeYears: 10 },
      { label: 'Matériel informatique et bureau', gross: M(200_000_000), depreciation: M(80_000_000), lifeYears: 5 },
    ])
    expect(d.stocks).toEqual([{ label: 'Carburant', cents: M(140_000_000) }, { label: 'Pièces détachées', cents: M(70_000_000) }])
  })

  it('reads the exchange-rate table', () => {
    expect(d.rates).toHaveLength(8)
    expect(d.rates[0]).toEqual({ date: '2026-03-01', currency: 'USD', rateMicro: 2_850_000_000 })
    expect(d.rates.at(-1)).toEqual({ date: '2026-03-31', currency: 'USD', rateMicro: 2_900_000_000 })
  })

  it('splits the fourteen operations with their dates', () => {
    expect(d.operations.map(o => o.ref)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14'])
    expect(d.operations.map(o => o.date)).toEqual(['2026-03-01', '2026-03-03', '2026-03-05', '2026-03-07', '2026-03-10', '2026-03-10', '2026-03-18', '2026-03-20', '2026-03-22', '2026-03-25', '2026-03-27', '2026-03-31', '2026-03-31', '2026-03-31'])
  })

  it('reads a fixed-asset invoice: piece, net amount, VAT, settlement, life', () => {
    const o = op('1')
    expect(o.piece).toBe('TR-001')
    expect(o.amounts.ht).toEqual({ cents: M(220_000), currency: 'USD' })
    expect(o.vatBp).toBe(1600)
    expect(o.settlements).toEqual([{ mode: 'banque', bp: 5000 }, { mode: 'credit', bp: 5000 }])
    expect(o.asset).toEqual({ lifeYears: 5, serviceDate: '2026-03-01' })
  })

  it('reads counterparties and settlement splits on purchases', () => {
    expect(op('2').counterparty).toBe('Katanga Diesel SARL')
    expect(op('2').settlements).toEqual([{ mode: 'credit', bp: 10_000 }])
    expect(op('3').counterparty).toBe('LubriParts SARL')
    expect(op('3').settlements).toEqual([{ mode: 'banque', bp: 3000 }, { mode: 'credit', bp: 7000 }])
    expect(op('8').counterparty).toBe('Atelier Mécanique du Katanga SARL')
    expect(op('8').piece).toBe('SUB-2026-009')
  })

  it('reads a sales invoice on credit', () => {
    const o = op('4')
    expect(o.piece).toBe('FAC-026')
    expect(o.counterparty).toBe('Copperbelt Processing Ltd')
    expect(o.amounts.ht).toEqual({ cents: M(180_000), currency: 'USD' })
    expect(o.settlements).toEqual([{ mode: 'credit', bp: 10_000 }])
    expect(op('10').counterparty).toBe('Mines du Lualaba SA')
  })

  it('reads receipts and payments with their means', () => {
    expect(op('5').amounts.main).toEqual({ cents: M(250_000_000), currency: 'CDF' })
    expect(op('5').means).toBe('banque')
    expect(op('6').amounts.main).toEqual({ cents: M(120_000_000), currency: 'CDF' })
    expect(op('6').means).toBe('banque')
  })

  it('reads a foreign-currency settlement with its two rates and invoice', () => {
    const o = op('7')
    expect(o.amounts.main).toEqual({ cents: M(80_000), currency: 'USD' })
    expect(o.refInvoice).toBe('FAC-026')
    expect(o.rates).toEqual({ invoice: 2_860_000_000, payment: 2_875_000_000 })
  })

  it('reads a loan repayment, bank charges without VAT, payroll and inventory', () => {
    expect(op('9').amounts.capital).toEqual({ cents: M(40_000_000), currency: 'CDF' })
    expect(op('9').amounts.interest).toEqual({ cents: M(8_000_000), currency: 'CDF' })
    expect(op('11').amounts.main).toEqual({ cents: M(1_200_000), currency: 'CDF' })
    expect(op('11').vatExempt).toBe(true)
    expect(op('12').payroll).toEqual({
      currency: 'USD', gross: M(70_000), incomeTax: M(4_500), employeeSocial: M(2_500), net: M(63_000), employerSocial: M(8_400), paidBy: 'banque',
    })
    expect(op('12').rates.explicit).toBe(2_900_000_000)
    expect(op('13').inventory).toEqual([{ label: 'Carburant', cents: M(175_000_000) }, { label: 'Pièces détachées', cents: M(95_000_000) }])
  })

  it('reads a one-line operation typed in the chat', () => {
    const one = parseDossier('Achat de fournitures de bureau pour 116 USD TTC le 12/03/2026, TVA de 16 % applicable et récupérable, payé en espèces.')
    expect(one.operations).toHaveLength(1)
    const o = one.operations[0]!
    expect(o.amounts.ttc).toEqual({ cents: 11_600, currency: 'USD' })
    expect(o.date).toBe('2026-03-12')
    expect(o.vatBp).toBe(1600)
    expect(o.settlements).toEqual([{ mode: 'caisse', bp: 10_000 }])
  })

  it('reports what is missing instead of inventing it', () => {
    const one = parseDossier('Facture fournisseur F-77 : achat de pièces détachées, TVA 16 %, à crédit.')
    expect(one.operations[0]!.missing).toEqual(expect.arrayContaining(['date', 'montant']))
  })
})

describe('a dossier pasted without its tabs', () => {
  const flat = parseDossier(TEXT.replace(/\t+/g, ' '))

  it('still reads single-amount rows: opening balance (sides from the accounts), stocks, inventory, payroll', () => {
    expect(flat.opening).toHaveLength(13)
    expect(flat.opening[0]).toEqual({ label: 'Caisse', debit: M(80_000_000), credit: null, sideUnknown: true })
    expect(flat.operations.find(o => o.ref === '13')!.inventory).toEqual([{ label: 'Carburant', cents: M(175_000_000) }, { label: 'Pièces détachées', cents: M(95_000_000) }])
    expect(flat.operations.find(o => o.ref === '12')!.payroll!.gross).toBe(M(70_000))
    expect(flat.rates).toHaveLength(8)
  })

  it('warns instead of guessing when a row holds several amounts without separators', () => {
    expect(flat.assets).toEqual([])
    expect(flat.warnings.some(w => /immobilisations/i.test(w) && /tabulation/i.test(w))).toBe(true)
  })
})
