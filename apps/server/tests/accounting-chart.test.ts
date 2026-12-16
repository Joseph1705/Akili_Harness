import { describe, expect, it } from 'vitest'
import { accountClass, Chart, normalSide, REFERENCE_CHART } from '../src/accounting/chart.js'

describe('OHADA chart of accounts', () => {
  const chart = new Chart(REFERENCE_CHART)

  it('holds the eight classes and the accounts the engine relies on', () => {
    for (const n of ['1', '2', '3', '4', '5', '6', '7', '8']) expect(chart.get(n)?.label).toBeTruthy()
    for (const n of ['101', '121', '162', '2451', '2845', '331', '401', '411', '422', '431', '4432', '4451', '4452', '4454', '4449', '447', '471', '481', '521', '571', '6033', '6042', '6044', '624', '631', '656', '661', '664', '671', '681', '706', '756']) {
      expect(chart.get(n), n).toBeDefined()
    }
  })

  it('gives the class and the usual balance side of an account', () => {
    expect(accountClass('4452')).toBe(4)
    expect(normalSide('521')).toBe('debit')
    expect(normalSide('2845')).toBe('credit')
    expect(normalSide('101')).toBe('credit')
    expect(normalSide('6033')).toBe('either')
    expect(normalSide('706')).toBe('credit')
  })

  it('labels an unknown sub-account by its nearest parent', () => {
    expect(chart.label('52101')).toBe(chart.get('521')!.label)
    expect(chart.exists('52101')).toBe(false)
    expect(chart.resolvable('52101')).toBe(true)
    expect(chart.resolvable('99')).toBe(false)
  })

  it('finds accounts by words in their label, accents ignored', () => {
    const found = chart.search('materiel de transport').map(a => a.number)
    expect(found).toContain('245')
  })

  it('adds a firm sub-account only under an existing account', () => {
    const custom = new Chart(REFERENCE_CHART, [{ number: '52101', label: 'Banque Rawbank USD' }])
    expect(custom.get('52101')?.label).toBe('Banque Rawbank USD')
    expect(() => new Chart(REFERENCE_CHART, [{ number: '99901', label: 'x' }])).toThrow()
  })

  it('maps the usual opening-balance wordings to accounts', () => {
    expect(chart.matchLabel('Caisse')).toBe('571')
    expect(chart.matchLabel('Banque')).toBe('521')
    expect(chart.matchLabel('Clients')).toBe('411')
    expect(chart.matchLabel('Avances fournisseurs')).toBe('409')
    expect(chart.matchLabel('Fournisseurs')).toBe('401')
    expect(chart.matchLabel('Emprunt bancaire')).toBe('162')
    expect(chart.matchLabel('Capital social')).toBe('101')
    expect(chart.matchLabel('Résultats antérieurs')).toBe('121')
    expect(chart.matchLabel('Dettes sociales')).toBe('431')
    expect(chart.matchLabel('Dettes fiscales hors TVA')).toBe('442')
    expect(chart.matchLabel('Licornes volantes')).toBeNull()
  })
})
