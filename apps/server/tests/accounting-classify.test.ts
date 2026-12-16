import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { classifyByRules, mergeClassification } from '../src/accounting/classify.js'
import { parseDossier } from '../src/accounting/parse.js'

const TEXT = readFileSync(new URL('../../../fixtures/accounting/katanga-mars-2026.md', import.meta.url), 'utf8')

describe('classifying operations by rules', () => {
  const ops = parseDossier(TEXT).operations

  it('gives each of the fourteen operations its kind and nature', () => {
    expect(ops.map(o => [o.ref, classifyByRules(o).type, classifyByRules(o).nature])).toEqual([
      ['1', 'achat_immobilisation', 'immobilisation_transport'],
      ['2', 'achat_stock', 'stock_carburant'],
      ['3', 'achat_stock', 'stock_pieces'],
      ['4', 'vente', 'sans_objet'],
      ['5', 'encaissement_client', 'sans_objet'],
      ['6', 'paiement_fournisseur', 'sans_objet'],
      ['7', 'encaissement_client', 'sans_objet'],
      ['8', 'achat_service', 'service_entretien'],
      ['9', 'remboursement_emprunt', 'sans_objet'],
      ['10', 'vente', 'sans_objet'],
      ['11', 'frais_bancaires', 'sans_objet'],
      ['12', 'paie', 'sans_objet'],
      ['13', 'inventaire', 'sans_objet'],
      ['14', 'amortissements', 'sans_objet'],
    ])
  })

  it('treats office supplies as a non-stocked purchase', () => {
    const op = parseDossier('Achat de fournitures de bureau pour 116 USD TTC le 12/03/2026, TVA 16 %, payé en espèces.').operations[0]!
    expect(classifyByRules(op)).toEqual({ type: 'achat_stock', nature: 'fournitures_non_stockees' })
  })
})

describe('merging the rules with the decision model', () => {
  const op = parseDossier(TEXT).operations.find(o => o.ref === '2')!
  const rules = classifyByRules(op)

  it('marks agreement when the model confirms the rules', () => {
    const c = mergeClassification(op, rules, { type: 'achat_stock', typeProbability: 0.97, nature: 'stock_carburant', natureProbability: 0.9 })
    expect(c).toMatchObject({ type: 'achat_stock', nature: 'stock_carburant', agreed: true })
  })

  it('keeps the rules and flags the operation when an unsure model disagrees', () => {
    const c = mergeClassification(op, rules, { type: 'achat_service', typeProbability: 0.55, nature: 'service_entretien', natureProbability: 0.5 })
    expect(c).toMatchObject({ type: 'achat_stock', nature: 'stock_carburant', agreed: false })
  })

  it('never lets even a confident model overturn a kind the rules recognised: it is flagged for the expert instead', () => {
    const c = mergeClassification(op, rules, { type: 'achat_service', typeProbability: 0.97, nature: 'service_transport', natureProbability: 0.95 })
    expect(c).toMatchObject({ type: 'achat_stock', nature: 'stock_carburant', agreed: false })
  })

  it('lets a confident model decide where the rules found nothing, if the operation has what that kind needs', () => {
    const unknown = parseDossier('Opération 1 — 5 mars 2026 : règlement divers\nMontant : 500 000 CDF, par virement.').operations[0]!
    const r = classifyByRules(unknown)
    expect(r.type).toBe('autre')
    expect(mergeClassification(unknown, r, { type: 'frais_bancaires', typeProbability: 0.9, nature: null, natureProbability: null })).toMatchObject({ type: 'frais_bancaires', agreed: false })
    // A payroll needs gross and net pay: this operation has neither, so it stays unrecognised.
    expect(mergeClassification(unknown, r, { type: 'paie', typeProbability: 0.95, nature: null, natureProbability: null }).type).toBe('autre')
  })

  it('lets a confident model name what was bought when the rules could only use a default category', () => {
    const vague = parseDossier('Facture fournisseur F-3 du 05/03/2026 : achat divers, Montant HT : 1 000 CDF, TVA : 16 %, à crédit.').operations[0]!
    const r = classifyByRules(vague)
    expect(r).toEqual({ type: 'achat_stock', nature: 'stock_fournitures' })
    expect(mergeClassification(vague, r, { type: 'achat_stock', typeProbability: 0.9, nature: 'stock_pieces', natureProbability: 0.85 }).nature).toBe('stock_pieces')
    // A category the rules found by name stays.
    expect(mergeClassification(op, rules, { type: 'achat_stock', typeProbability: 0.9, nature: 'stock_pieces', natureProbability: 0.95 })).toMatchObject({ nature: 'stock_carburant', agreed: false })
  })

  it('works without the model (rules only)', () => {
    expect(mergeClassification(op, rules, null)).toMatchObject({ type: 'achat_stock', model: null, agreed: null })
  })
})
