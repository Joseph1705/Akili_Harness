/** Reading job tickets from a WhatsApp message or an e-mail, without any model (local reading), and checking a model's answer. */
import { describe, expect, it } from 'vitest'
import { normalizeModelReading, readLocally, ticketKey } from '../src/tickets/parse.js'
import { contractInText, matchContract } from '../src/tickets/evaluate.js'

describe('local reading of a message (no model)', () => {
  it('reads the fields of the original system: contract, job, truck, tonnes, ticket', () => {
    const r = readLocally('Contract CTR080, job J010, truck T80, 180 tonnes, ticket TK100')
    expect(r.classification).toBe('job')
    expect(r.tickets).toHaveLength(1)
    expect(r.tickets[0]).toMatchObject({ contract: 'CTR080', job: 'J010', truck: 'T80', tonnes: '180', ticket: 'TK100' })
  })

  it('understands French and informal writing, decimal commas, dates', () => {
    const r = readLocally('Bonjour, livraison du 28/11/2026 : contrat BC-0080, camion T12, 32,5 tonnes, ticket n° TKT-2201, job J7')
    expect(r.tickets[0]).toMatchObject({ contract: 'BC-0080', truck: 'T12', tonnes: '32.5', ticket: 'TKT-2201', job: 'J7', date: '2026-11-28', kind: 'LOAD' })
  })

  it('reads several tickets written as separate blocks (an e-mail listing the day)', () => {
    const r = readLocally('Contrat CTR080\nTicket TK101 camion T80 120 tonnes\n\nTicket TK102 camion T81 95,25 tonnes\n\nMerci')
    expect(r.tickets.map(t => [t.ticket, t.truck, t.tonnes])).toEqual([['TK101', 'T80', '120'], ['TK102', 'T81', '95.25']])
    // The contract written once applies to every block.
    expect(r.tickets.every(t => t.contract === 'CTR080')).toBe(true)
  })

  it('leaves missing fields empty and never invents them', () => {
    const r = readLocally('Camion T80 chargé, 40 tonnes')
    expect(r.tickets[0]).toMatchObject({ truck: 'T80', tonnes: '40', ticket: null, contract: null, job: null })
  })

  it('classifies small talk as not a ticket', () => {
    expect(readLocally('Bonjour, vous êtes ouverts demain ?').classification).toBe('other')
    expect(readLocally('ok merci').tickets).toEqual([])
  })

  it('does not take a truck or ticket number from inside other words', () => {
    const r = readLocally('Contrat CTR080 ticket TK55 30 tonnes, note: TKTKT et ATTENTION')
    expect(r.tickets[0]!.ticket).toBe('TK55')
    expect(r.tickets[0]!.truck).toBeNull()
  })

  it('normalizes ticket numbers for duplicate detection', () => {
    expect(ticketKey('tk-100')).toBe(ticketKey('TK100'))
    expect(ticketKey('TKT 2201')).toBe('TKT2201')
    expect(ticketKey(null)).toBeNull()
  })
})

describe("a model's answer is validated like any untrusted input", () => {
  it('keeps well-formed tickets and cleans values', () => {
    const r = normalizeModelReading({
      classification: 'job', suspicious_instructions: false,
      tickets: [{ ticket: ' TK100, ', contract: 'CTR080.', job: 'J010', truck: 'T80', tonnes: '180,5', date: '2026-11-28', kind: 'LOAD', notes: null }],
    })
    expect(r.tickets[0]).toMatchObject({ ticket: 'TK100', contract: 'CTR080', tonnes: '180.5', date: '2026-11-28', kind: 'LOAD' })
  })

  it('drops impossible values rather than trusting them', () => {
    const r = normalizeModelReading({
      classification: 'job', suspicious_instructions: true,
      tickets: [{ ticket: 'TK1', contract: null, job: null, truck: null, tonnes: '-5', date: '28 novembre', kind: 'BULLDOZER', notes: 'x'.repeat(5000) }],
    })
    expect(r.tickets[0]).toMatchObject({ tonnes: null, date: null, kind: null })
    expect(r.tickets[0]!.notes!.length).toBeLessThanOrEqual(500)
    expect(r.suspicious).toBe(true)
  })

  it('treats an unknown classification as "other" and caps the number of tickets', () => {
    expect(normalizeModelReading({ classification: 'hack', tickets: [] }).classification).toBe('other')
    const many = Array.from({ length: 80 }, (_, i) => ({ ticket: `TK${i}`, tonnes: '1' }))
    expect(normalizeModelReading({ classification: 'job', tickets: many }).tickets).toHaveLength(50)
  })
})

describe('contract recognised by code', () => {
  const contracts = [
    { id: 'a', reference: 'CTR080', po_number: 'BC-0080', rates: [] },
    { id: 'b', reference: 'CT-LUA-07', po_number: 'BC-LUA-221', rates: [] },
  ]
  it('by the number the message gives, dashes and spaces ignored', () => {
    expect(matchContract(contracts, 'ctr-080')?.id).toBe('a')
    expect(matchContract(contracts, 'BC LUA 221')?.id).toBe('b')
    expect(matchContract(contracts, 'X')).toBeUndefined()
  })
  it('anywhere in the message when no "contrat" word introduced it, only as a whole word', () => {
    expect(contractInText(contracts, 'CT-LUA-07 ticket TK7781 camion B12 32 tonnes')?.id).toBe('b')
    expect(contractInText(contracts, 'livré pour bc-0080, merci')?.id).toBe('a')
    expect(contractInText(contracts, 'ticket XCTR0809 et 2 tonnes')).toBeUndefined()
  })
})
