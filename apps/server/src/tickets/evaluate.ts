/**
 * What a ticket is, decided by code (rule 6): which contract (by its reference or purchase-order number), which service
 * of that contract it is priced at, what is still missing, whether it repeats a ticket already received, and so whether
 * it is ready to be invoiced. A person can correct every proposed field; this is run again after each change.
 */
import type { Db } from '../db.js'
import type { Rate } from '../invoicing/clients.js'
import { ticketKey } from './parse.js'

/** Without these a ticket cannot be invoiced. */
export const BLOCKING = ['ticket', 'tonnes', 'contract', 'rate'] as const
/** Shown as missing, without blocking the invoice. */
export const SOFT = ['truck', 'job'] as const

export interface TicketRow {
  id: string
  message_id: string | null
  ticket: string | null
  contract_text: string | null
  contract_id: string | null
  rate_code: string | null
  job: string | null
  truck: string | null
  tonnes: string | null
  status: string
  created_at: string | Date
}

export interface ContractRow { id: string; reference: string; po_number: string; rates: Rate[] }

const alnum = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** The contract named in a message, by reference or purchase-order number, spaces and dashes ignored. */
export function matchContract(contracts: ContractRow[], text: string | null): ContractRow | undefined {
  if (!text) return undefined
  const wanted = alnum(text)
  if (wanted.length < 2) return undefined
  return contracts.find(c => alnum(c.reference) === wanted || alnum(c.po_number) === wanted)
}

/**
 * A contract number written anywhere in the message, as a whole word ("CT-LUA-07 ticket…", "pour bc-0080"): used when
 * no "contrat" word introduced it. Longest numbers first, so "BC-LUA-221" wins over a shorter one inside it.
 */
export function contractInText(contracts: ContractRow[], text: string | null | undefined): ContractRow | undefined {
  if (!text) return undefined
  const pattern = (code: string) => {
    const parts = code.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
    return parts.join('').length >= 3 ? new RegExp(`(?<![A-Za-z0-9])${parts.join('[-\\s/.]?')}(?![A-Za-z0-9])`, 'i') : null
  }
  const candidates = contracts.flatMap(c => [c.reference, c.po_number].map(code => ({ c, code, re: pattern(code) })))
    .filter(x => x.re).sort((a, b) => alnum(b.code).length - alnum(a.code).length)
  return candidates.find(x => x.re!.test(text))?.c
}

const isTonne = (unit: string) => /^(?:t|tonnes?|tons?|tonnage)$/i.test(unit.trim().replace(/\.$/, ''))

/** The service a load is priced at: the one chosen, else the contract's only service, else its only service in tonnes. */
export function chooseRate(rates: Rate[], wanted: string | null): Rate | undefined {
  if (wanted) return rates.find(r => r.code === wanted)
  if (rates.length === 1) return rates[0]
  const tonnes = rates.filter(r => isTonne(r.unit))
  return tonnes.length === 1 ? tonnes[0] : undefined
}

/** Recompute contract, service, missing fields and status of one ticket, and store them. */
export async function settleTicket(db: Db, orgId: string, id: string): Promise<void> {
  const t = await db.get<TicketRow>('SELECT id, message_id, ticket, contract_text, contract_id, rate_code, job, truck, tonnes, status, created_at FROM job_tickets WHERE id = ? AND org_id = ?', id, orgId)
  if (!t || t.status === 'invoiced' || t.status === 'rejected') return
  const contracts = await db.all<ContractRow>('SELECT id, reference, po_number, rates FROM contracts WHERE org_id = ?', orgId)
  let contract = (t.contract_id ? contracts.find(c => c.id === t.contract_id) : undefined) ?? matchContract(contracts, t.contract_text)
  if (!contract && !t.contract_id && t.message_id) {
    const msg = await db.get<{ subject: string | null; body: string }>('SELECT subject, body FROM inbound_messages WHERE id = ? AND org_id = ?', t.message_id, orgId)
    contract = contractInText(contracts, msg ? [msg.subject, msg.body].filter(Boolean).join('\n') : null)
  }
  const rate = contract ? chooseRate(contract.rates, t.rate_code && contract.rates.some(r => r.code === t.rate_code) ? t.rate_code : null) : undefined
  const present: Record<string, boolean> = {
    ticket: Boolean(t.ticket), tonnes: Boolean(t.tonnes && Number(t.tonnes) > 0), contract: Boolean(contract), rate: Boolean(rate),
    truck: Boolean(t.truck), job: Boolean(t.job),
  }
  const missing = [...BLOCKING, ...SOFT].filter(k => !present[k])
  const key = ticketKey(t.ticket)
  // The same ticket number already received (and not set aside): this one waits as a duplicate.
  const twin = key ? await db.get(`SELECT 1 FROM job_tickets WHERE org_id = ? AND ticket_key = ? AND id <> ? AND status IN ('needs_info', 'ready', 'invoiced')
    AND (status = 'invoiced' OR (created_at, id) < (SELECT created_at, id FROM job_tickets WHERE id = ? AND org_id = ?)) LIMIT 1`, orgId, key, id, id, orgId) : undefined
  const status = twin ? 'duplicate' : BLOCKING.some(k => !present[k]) ? 'needs_info' : 'ready'
  await db.run(`UPDATE job_tickets SET ticket_key = ?, contract_id = ?, rate_code = ?, missing = ?, status = ?, updated_at = now() WHERE id = ? AND org_id = ?`,
    key, contract?.id ?? null, rate?.code ?? null, missing, status, id, orgId)
}
