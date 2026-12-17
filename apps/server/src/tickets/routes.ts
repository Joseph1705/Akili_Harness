/**
 * The queue of job tickets read from WhatsApp and Gmail (DIRECTIVES §4, rules 6 and 7):
 * - tickets to complete, ready ones grouped by contract with an estimate computed by code, invoiced, set aside;
 * - a person corrects any proposed field (the status is recomputed), sets a ticket aside or brings it back;
 * - a person picks ready tickets of ONE contract and makes ONE draft invoice of them (1 credit): one line per service,
 *   quantities summed, prices from the contract, totals and VAT by code, "Document non fiscal". The draft is then
 *   validated like any other. Rejecting that draft puts its tickets back in the queue.
 */
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { audit } from '../audit.js'
import { CAN, orgOf } from '../auth/context.js'
import { applyCredit, InsufficientCredits } from '../billing/wallet.js'
import type { Db } from '../db.js'
import { badRequest, HttpError, notFound } from '../errors.js'
import type { ActivityReport } from '../documents/parse-report.js'
import { clientById, contractById, type Client, type Contract } from '../invoicing/clients.js'
import { formatMoney, formatQty, parseQty } from '../invoicing/compute.js'
import { buildDraft, type Draft, type OrgTaxProfile } from '../invoicing/draft.js'
import { nextNumber } from '../invoicing/numbering.js'
import { idempotent, insertDraft } from '../invoicing/store.js'
import { buildInvoice, InvoiceInput } from '../invoicing/build.js'
import { resolveClient } from '../invoicing/routes.js'
import { settleTicket } from './evaluate.js'
import { decimal } from './parse.js'

export interface TicketView {
  id: string; status: string; channel: string; ticket: string | null; contract_text: string | null; contract_id: string | null
  rate_code: string | null; job: string | null; truck: string | null; tonnes: string | null; work_date: string | null; kind: string | null
  notes: string | null; missing: string[]; reject_reason: string | null; invoice_id: string | null; invoice_number: string | null
  extraction_method: string | null; suspicious: boolean; created_at: string; sender: string | null; sender_name: string | null
  subject: string | null; message: string | null; contract_reference: string | null; client_name: string | null
}

const SELECT = `SELECT t.id, t.status, t.channel, t.ticket, t.contract_text, t.contract_id, t.rate_code, t.job, t.truck, t.tonnes,
  to_char(t.work_date, 'YYYY-MM-DD') AS work_date, t.kind, t.notes, t.missing, t.reject_reason, t.invoice_id, i.number AS invoice_number,
  t.extraction_method, t.suspicious, t.created_at, m.sender, m.sender_name, m.subject, left(m.body, 600) AS message,
  k.reference AS contract_reference, c.name AS client_name
  FROM job_tickets t
  LEFT JOIN inbound_messages m ON m.id = t.message_id AND m.org_id = t.org_id
  LEFT JOIN contracts k ON k.id = t.contract_id AND k.org_id = t.org_id
  LEFT JOIN clients c ON c.id = k.client_id AND c.org_id = t.org_id
  LEFT JOIN invoices i ON i.id = t.invoice_id AND i.org_id = t.org_id`

const dayFr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const dayOf = (t: { work_date: string | null; created_at: string | Date }) => t.work_date ?? new Date(t.created_at).toISOString().slice(0, 10)

/** Milli-tonnes back to the report's dot notation ("1234.5"). */
function dotQty(milli: number): string {
  return formatQty(milli).replace(/\s/g, '').replace(',', '.')
}

interface Batch { report: ActivityReport; draft: Draft; notes: string; period: string; tickets: TicketView[] }

/** The draft one invoice of these tickets would be: lines per service of the contract, every number by code. */
export function batchDraft(tickets: TicketView[], contract: Contract, client: Client, org: OrgTaxProfile): Batch {
  const byRate = new Map<string, number>()
  for (const t of tickets) byRate.set(t.rate_code!, (byRate.get(t.rate_code!) ?? 0) + parseQty(t.tonnes!))
  const lines = [...byRate.entries()].map(([code, milli]) => {
    const rate = contract.rates.find(r => r.code === code)!
    const n = tickets.filter(t => t.rate_code === code).length
    return { code, label: `${rate.label} — ${n} ticket${n > 1 ? 's' : ''}`.slice(0, 200), unit: rate.unit, qty: dotQty(milli) }
  })
  const days = tickets.map(dayOf).sort()
  const period = days[0] === days.at(-1) ? `le ${dayFr(days[0]!)}` : `du ${dayFr(days[0]!)} au ${dayFr(days.at(-1)!)}`
  const report: ActivityReport = { number: `TICKETS-${tickets.length}`, po: contract.po_number, client: client.name, period, lines }
  const draft = buildDraft(report, contract, client, org)
  const list = tickets.map(t => `${t.ticket} (${dayFr(dayOf(t))}${t.truck ? `, ${t.truck}` : ''}, ${dotQty(parseQty(t.tonnes!)).replace('.', ',')} ${contract.rates.find(r => r.code === t.rate_code)?.unit ?? ''})`.replace(/ \)$/, ')'))
  let notes = `Tickets : ${list.join(' ; ')}`
  if (notes.length > 1000) {
    const kept: string[] = []
    for (const item of list) { if (`Tickets : ${[...kept, item].join(' ; ')} … et ${list.length - kept.length - 1} autres`.length > 990) break; kept.push(item) }
    notes = `Tickets : ${kept.join(' ; ')} … et ${list.length - kept.length} autres`
  }
  draft.checks.splice(draft.checks.length - 1, 0, {
    id: 'tickets', status: 'info', title: `${tickets.length} ticket${tickets.length > 1 ? 's' : ''} regroupé${tickets.length > 1 ? 's' : ''}`,
    note: `Lus dans WhatsApp ou Gmail, vérifiés dans la file des tickets. ${notes}`.slice(0, 1000),
  })
  return { report, draft, notes, period, tickets }
}

async function taxProfile(db: Db, orgId: string): Promise<OrgTaxProfile> {
  return (await db.get<OrgTaxProfile>('SELECT nif, rccm, vat_status FROM organizations WHERE id = ?', orgId))!
}

const Fields = z.object({
  ticket: z.string().trim().max(40).nullable().optional(),
  contract_id: z.string().uuid().nullable().optional(),
  rate_code: z.string().trim().max(20).nullable().optional(),
  job: z.string().trim().max(40).nullable().optional(),
  truck: z.string().trim().max(40).nullable().optional(),
  tonnes: z.string().trim().max(20).nullable().optional(),
  work_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date au format AAAA-MM-JJ.').nullable().optional(),
  kind: z.enum(['LOAD', 'SERVICE']).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
}).strict()

export async function ticketRoutes(app: FastifyInstance): Promise<void> {
  // ── Invoices proposed by the model from the context of a message (any billable work) ──────────────────────────
  app.get('/proposals', async (request) => {
    const org = orgOf(request)
    const { status } = z.object({ status: z.enum(['proposed', 'invoiced', 'dismissed']).default('proposed') }).parse(request.query)
    const proposals = await app.deps.db.all(`SELECT p.id, p.channel, p.client_name, p.client_id, c.name AS client_matched, p.currency, p.reference,
      to_char(p.work_date, 'YYYY-MM-DD') AS work_date, p.columns, p.lines, p.notes, p.status, p.invoice_id, i.number AS invoice_number, p.extraction_method, p.created_at,
      m.sender, m.sender_name, m.subject, m.body AS message
      FROM message_invoices p JOIN inbound_messages m ON m.id = p.message_id AND m.org_id = p.org_id
      LEFT JOIN clients c ON c.id = p.client_id AND c.org_id = p.org_id LEFT JOIN invoices i ON i.id = p.invoice_id AND i.org_id = p.org_id
      WHERE p.org_id = ? AND p.status = ? ORDER BY p.created_at DESC LIMIT 100`, org.id, status)
    return { proposals }
  })

  /** One click: the proposal, completed by a person, becomes a draft invoice (1 credit). Totals by code (rule 6). */
  app.post('/proposals/:id/invoice', async (request) => {
    const org = orgOf(request, CAN.operate)
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params)
    const input = InvoiceInput.parse(request.body)
    return idempotent(app.deps.db, org.id, request, async () => {
      try {
        return await app.deps.db.tx(async tx => {
          const p = await tx.get<{ id: string; message_id: string; status: string }>('SELECT id, message_id, status FROM message_invoices WHERE id = ? AND org_id = ? FOR UPDATE', id, org.id)
          if (!p) throw notFound('Proposition')
          if (p.status !== 'proposed') throw new HttpError(409, 'not_proposed', 'Cette proposition a déjà été facturée ou écartée.')
          const client = await resolveClient(tx, org.id, input.client)
          const built = buildInvoice(input, client, await taxProfile(tx, org.id))
          const inv = await insertDraft(tx, {
            orgId: org.id, source: 'message', clientId: client.id, built, currency: input.currency, issueDate: input.issue_date, dueDate: input.due_date,
            reference: input.reference, poNumber: input.po_number, period: input.period, notes: input.notes, createdBy: request.user!.id, columns: input.columns,
          })
          await tx.run("UPDATE message_invoices SET status = 'invoiced', invoice_id = ?, client_id = ?, updated_by = ?, updated_at = now() WHERE id = ? AND org_id = ?", inv.id, client.id, request.user!.id, id, org.id)
          // The message's tickets, if any, are billed by this invoice: never twice.
          await tx.run("UPDATE job_tickets SET status = 'invoiced', invoice_id = ?, updated_by = ?, updated_at = now() WHERE org_id = ? AND message_id = ? AND status IN ('needs_info', 'ready')",
            inv.id, request.user!.id, org.id, p.message_id)
          await applyCredit(tx, { orgId: org.id, type: 'consumption', amount: -1, operationKey: `message:${id}`, invoiceId: inv.id, actorUserId: request.user!.id })
          await audit(tx, { orgId: org.id, userId: request.user!.id }, 'invoice.drafted', 'invoice', inv.id, { source: 'message', proposal: id, number: inv.number })
          return { invoice: { id: inv.id, number: inv.number, total: `${formatMoney(built.totalCents)} ${input.currency}` } }
        })
      } catch (error) {
        if (error instanceof InsufficientCredits) throw new HttpError(402, 'insufficient_credits', `Crédits épuisés (solde : ${error.balance}) : rechargez votre compte pour créer cette facture.`)
        throw error
      }
    })
  })

  app.post('/proposals/:id/dismiss', async (request) => {
    const org = orgOf(request, CAN.operate)
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params)
    const changed = await app.deps.db.run("UPDATE message_invoices SET status = 'dismissed', updated_by = ?, updated_at = now() WHERE id = ? AND org_id = ? AND status = 'proposed'", request.user!.id, id, org.id)
    if (!changed) throw notFound('Proposition')
    await audit(app.deps.db, { orgId: org.id, userId: request.user!.id }, 'tickets.proposal_dismissed', 'message_invoice', id)
    return { ok: true }
  })

  const { db } = app.deps
  const Id = z.object({ id: z.string().uuid() })

  const load = async (orgId: string, id: string) => {
    const t = await db.get<TicketView>(`${SELECT} WHERE t.id = ? AND t.org_id = ?`, id, orgId)
    if (!t) throw notFound('Ticket')
    return t
  }

  /** The queue: counts, tickets of one status, and the ready ones grouped by contract with what they would invoice. */
  app.get('/', async (request) => {
    const org = orgOf(request)
    const q = z.object({ status: z.enum(['needs_info', 'ready', 'duplicate', 'rejected', 'invoiced']).optional() }).parse(request.query)
    const counts = Object.fromEntries((await db.all<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM job_tickets WHERE org_id = ? GROUP BY status', org.id)).map(r => [r.status, r.n]))
    const tickets = await db.all<TicketView>(`${SELECT} WHERE t.org_id = ? AND (?::text IS NULL OR t.status = ?::text)
      ORDER BY t.created_at DESC LIMIT 500`, org.id, q.status ?? null, q.status ?? null)
    const ready = await db.all<TicketView>(`${SELECT} WHERE t.org_id = ? AND t.status = 'ready' ORDER BY t.work_date NULLS LAST, t.created_at LIMIT 1000`, org.id)
    const groups = []
    const tax = await taxProfile(db, org.id)
    for (const contractId of [...new Set(ready.map(t => t.contract_id!))]) {
      const contract = await contractById(db, org.id, contractId)
      const client = contract && await clientById(db, org.id, contract.client_id)
      if (!contract || !client) continue
      const mine = ready.filter(t => t.contract_id === contractId)
      const { draft } = batchDraft(mine, contract, client, tax)
      groups.push({
        contract: { id: contract.id, reference: contract.reference, po_number: contract.po_number, currency: contract.currency, client_name: client.name },
        ticket_ids: mine.map(t => t.id),
        estimate: { lines: draft.lines, subtotal_cents: draft.subtotalCents, vat_cents: draft.vatCents, total_cents: draft.totalCents },
      })
    }
    const contracts = (await db.all<{ id: string; reference: string; po_number: string; client_name: string; rates: Array<{ code: string; label: string; unit: string }> }>(
      `SELECT k.id, k.reference, k.po_number, c.name AS client_name, k.rates FROM contracts k JOIN clients c ON c.id = k.client_id AND c.org_id = k.org_id
       WHERE k.org_id = ? ORDER BY c.name, k.reference`, org.id)).map(k => ({ ...k, rates: k.rates.map(r => ({ code: r.code, label: r.label, unit: r.unit })) }))
    return { counts, tickets, groups, contracts }
  })

  /** Messages that gave no ticket (set aside), recent first: a person may turn one into a ticket. */
  app.get('/messages', async (request) => {
    const org = orgOf(request)
    return {
      messages: await db.all(`SELECT id, channel, sender, sender_name, subject, left(body, 600) AS body, received_at, status, error FROM inbound_messages
        WHERE org_id = ? AND status IN ('ignored', 'failed') ORDER BY received_at DESC LIMIT 100`, org.id),
    }
  })

  /** A ticket typed by a person, or made from a message that gave none. */
  app.post('/', async (request) => {
    const org = orgOf(request, CAN.operate)
    const body = Fields.extend({ message_id: z.string().uuid().optional() }).strict().parse(request.body)
    let channel: 'manual' | 'whatsapp' | 'gmail' = 'manual'
    if (body.message_id) {
      const msg = await db.get<{ channel: 'whatsapp' | 'gmail' }>('SELECT channel FROM inbound_messages WHERE id = ? AND org_id = ?', body.message_id, org.id)
      if (!msg) throw notFound('Message')
      channel = msg.channel
    }
    const tonnes = body.tonnes ? decimal(body.tonnes) : null
    if (body.tonnes && !tonnes) throw badRequest('Tonnes : nombre positif, 3 décimales au plus.')
    if (body.contract_id && !await contractById(db, org.id, body.contract_id)) throw notFound('Contrat')
    const id = randomUUID()
    await db.run(`INSERT INTO job_tickets (id, org_id, message_id, channel, ticket, contract_id, rate_code, job, truck, tonnes, work_date, kind, notes, status, extraction_method, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'needs_info', 'manual', ?)`,
    id, org.id, body.message_id ?? null, channel, body.ticket?.toUpperCase() || null, body.contract_id ?? null, body.rate_code || null, body.job?.toUpperCase() || null,
    body.truck?.toUpperCase() || null, tonnes, body.work_date ?? null, body.kind ?? null, body.notes || null, request.user!.id)
    if (body.message_id) await db.run("UPDATE inbound_messages SET status = 'ticket' WHERE id = ? AND org_id = ?", body.message_id, org.id)
    await settleTicket(db, org.id, id)
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'ticket.created', 'ticket', id)
    return { ticket: await load(org.id, id) }
  })

  /** Correct what was read. Contract, service and status are recomputed by code. */
  app.patch('/:id', async (request) => {
    const org = orgOf(request, CAN.operate)
    const { id } = Id.parse(request.params)
    const body = Fields.parse(request.body)
    const t = await load(org.id, id)
    if (t.status === 'invoiced' || t.status === 'rejected') throw new HttpError(409, 'locked', t.status === 'invoiced' ? 'Ce ticket est déjà facturé.' : 'Remettez ce ticket dans la file avant de le modifier.')
    if (body.tonnes !== undefined && body.tonnes !== null && body.tonnes !== '' && !decimal(body.tonnes)) throw badRequest('Tonnes : nombre positif, 3 décimales au plus.')
    if (body.contract_id && !await contractById(db, org.id, body.contract_id)) throw notFound('Contrat')
    const set: string[] = []
    const values: Array<string | null> = []
    const put = (column: string, value: string | null) => { set.push(`${column} = ?`); values.push(value) }
    if (body.ticket !== undefined) put('ticket', body.ticket?.toUpperCase() || null)
    if (body.contract_id !== undefined) { put('contract_id', body.contract_id); if (body.contract_id === null) put('contract_text', null) }
    if (body.rate_code !== undefined) put('rate_code', body.rate_code || null)
    if (body.job !== undefined) put('job', body.job?.toUpperCase() || null)
    if (body.truck !== undefined) put('truck', body.truck?.toUpperCase() || null)
    if (body.tonnes !== undefined) put('tonnes', body.tonnes ? decimal(body.tonnes) : null)
    if (body.work_date !== undefined) put('work_date', body.work_date)
    if (body.kind !== undefined) put('kind', body.kind)
    if (body.notes !== undefined) put('notes', body.notes || null)
    if (set.length) {
      await db.run(`UPDATE job_tickets SET ${set.join(', ')}, updated_by = ?, updated_at = now() WHERE id = ? AND org_id = ?`, ...values, request.user!.id, id, org.id)
    }
    await settleTicket(db, org.id, id)
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'ticket.updated', 'ticket', id, { fields: Object.keys(body) })
    return { ticket: await load(org.id, id) }
  })

  app.post('/:id/reject', async (request) => {
    const org = orgOf(request, CAN.operate)
    const { id } = Id.parse(request.params)
    const { reason } = z.object({ reason: z.string().trim().min(3, 'Indiquez la raison.').max(300) }).strict().parse(request.body)
    const changed = await db.run("UPDATE job_tickets SET status = 'rejected', reject_reason = ?, updated_by = ?, updated_at = now() WHERE id = ? AND org_id = ? AND status <> 'invoiced'",
      reason, request.user!.id, id, org.id)
    if (!changed) throw new HttpError(409, 'locked', 'Ticket introuvable ou déjà facturé.')
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'ticket.rejected', 'ticket', id, { reason })
    return { ticket: await load(org.id, id) }
  })

  app.post('/:id/restore', async (request) => {
    const org = orgOf(request, CAN.operate)
    const { id } = Id.parse(request.params)
    const changed = await db.run("UPDATE job_tickets SET status = 'needs_info', reject_reason = NULL, updated_by = ?, updated_at = now() WHERE id = ? AND org_id = ? AND status = 'rejected'",
      request.user!.id, id, org.id)
    if (!changed) throw new HttpError(409, 'locked', "Ce ticket n'est pas écarté.")
    await settleTicket(db, org.id, id)
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'ticket.restored', 'ticket', id)
    return { ticket: await load(org.id, id) }
  })

  /** One draft invoice from the chosen ready tickets of one contract. 1 credit, inside the same transaction. */
  app.post('/invoice', async (request) => {
    const org = orgOf(request, CAN.operate)
    const { ticket_ids } = z.object({ ticket_ids: z.array(z.string().uuid()).min(1, 'Choisissez au moins un ticket.').max(500) }).strict().parse(request.body)
    return idempotent(db, org.id, request, async () => {
      const ids = [...new Set(ticket_ids)]
      const invoiceId = randomUUID()
      let created: { number: string; total: number; currency: string; count: number }
      try {
        created = await db.tx(async tx => {
          await tx.run('SELECT 1 FROM job_tickets WHERE org_id = ? AND id = ANY(?::uuid[]) FOR UPDATE', org.id, ids)
          const tickets = await tx.all<TicketView>(`${SELECT} WHERE t.org_id = ? AND t.id = ANY(?::uuid[]) ORDER BY t.work_date NULLS LAST, t.created_at`, org.id, ids)
          if (tickets.length !== ids.length) throw notFound('Ticket')
          const notReady = tickets.filter(t => t.status !== 'ready')
          if (notReady.length) throw new HttpError(409, 'not_ready', `Ticket${notReady.length > 1 ? 's' : ''} pas prêt${notReady.length > 1 ? 's' : ''} : ${notReady.map(t => t.ticket ?? '(sans numéro)').slice(0, 10).join(', ')}. Complétez-les ou retirez-les de la sélection.`)
          const contractIds = new Set(tickets.map(t => t.contract_id))
          if (contractIds.size !== 1) throw badRequest('Une facture regroupe les tickets d\'un seul contrat : choisissez des tickets du même contrat.')
          const contract = (await contractById(tx, org.id, tickets[0]!.contract_id!))!
          const client = (await clientById(tx, org.id, contract.client_id))!
          if (tickets.some(t => !contract.rates.some(r => r.code === t.rate_code))) throw badRequest('Prestation inconnue du contrat sur un ticket : choisissez-la dans la file.')
          const batch = batchDraft(tickets, contract, client, await taxProfile(tx, org.id))
          const issue = await tx.get<{ issue: string; due: string; year: number }>(`SELECT current_date::text AS issue, (current_date + ?::int)::text AS due,
            extract(year FROM current_date)::int AS year`, contract.payment_terms_days)
          const number = await nextNumber(tx, org.id, issue!.year, 'P')
          await tx.run(`INSERT INTO invoices (id, org_id, client_id, contract_id, number, status, source, currency, lines, subtotal_cents, vat_rate_bp, vat_cents,
            total_cents, issue_date, due_date, po_number, period, notes, checks, created_by)
            VALUES (?, ?, ?, ?, ?, 'draft', 'tickets', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          invoiceId, org.id, client.id, contract.id, number, contract.currency, JSON.stringify(batch.draft.lines), batch.draft.subtotalCents,
          batch.draft.vatRateBp, batch.draft.vatCents, batch.draft.totalCents, issue!.issue, issue!.due, contract.po_number, batch.period,
          batch.notes, JSON.stringify(batch.draft.checks), request.user!.id)
          await tx.run("UPDATE job_tickets SET status = 'invoiced', invoice_id = ?, updated_by = ?, updated_at = now() WHERE org_id = ? AND id = ANY(?::uuid[])",
            invoiceId, request.user!.id, org.id, ids)
          await applyCredit(tx, { orgId: org.id, type: 'consumption', amount: -1, operationKey: `tickets:${invoiceId}`, invoiceId, actorUserId: request.user!.id })
          await audit(tx, { orgId: org.id, userId: request.user!.id }, 'invoice.drafted', 'invoice', invoiceId, { source: 'tickets', tickets: ids.length, number })
          return { number, total: batch.draft.totalCents, currency: contract.currency, count: ids.length }
        })
      } catch (error) {
        if (error instanceof InsufficientCredits) throw new HttpError(402, 'insufficient_credits', `Crédits épuisés (solde : ${error.balance}) : rechargez votre compte pour créer cette facture.`)
        throw error
      }
      return { invoice: { id: invoiceId, number: created.number, total: `${formatMoney(created.total)} ${created.currency}`, tickets: created.count } }
    })
  })
}

/** An invoice made of tickets was rejected: its tickets go back to the queue, ready to be invoiced again. */
export async function releaseTickets(db: Db, orgId: string, invoiceId: string): Promise<void> {
  // An invoice made from a message's proposal: the proposal goes back to the queue too.
  await db.run("UPDATE message_invoices SET status = 'proposed', invoice_id = NULL, updated_at = now() WHERE org_id = ? AND invoice_id = ?", orgId, invoiceId)
  const ids = await db.all<{ id: string }>("UPDATE job_tickets SET status = 'needs_info', invoice_id = NULL, updated_at = now() WHERE org_id = ? AND invoice_id = ? RETURNING id", orgId, invoiceId)
  for (const { id } of ids) await settleTicket(db, orgId, id)
}
