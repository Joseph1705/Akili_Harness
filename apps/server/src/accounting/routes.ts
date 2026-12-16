/**
 * Accounting screen API (compta.md §8–11). Roles: owner and admin = administrateur; accountant = expert-comptable
 * (validates); operator = collaborateur comptable (corrects proposals, does not validate); reader = client (reads).
 * Every figure comes from the stored entries.
 */
import type { FastifyInstance } from 'fastify'
import ExcelJS from 'exceljs'
import { z } from 'zod'
import { audit } from '../audit.js'
import { CAN, orgOf, type Role } from '../auth/context.js'
import { badRequest } from '../errors.js'
import { dossierBooks } from './agent.js'
import { formatAmount } from './money.js'
import { dossierOf, listEntries, loadChart, rejectEntry, reverseEntry, updateEntry, validateEntry } from './store.js'
import { JOURNALS } from './types.js'

export const ACC_CAN = {
  read: CAN.read,
  correct: ['owner', 'admin', 'operator', 'accountant'] as readonly Role[],
  validate: ['owner', 'admin', 'accountant'] as readonly Role[],
  configure: CAN.configure,
}

const id = z.object({ id: z.string().uuid() })
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date au format AAAA-MM-JJ.')
const cents = z.number().int().min(0).max(9_000_000_000_000_000)

export async function accountingRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps

  app.get('/dossiers', async (request) => {
    const org = orgOf(request, ACC_CAN.read)
    const dossiers = await db.all(`SELECT d.id, d.name, d.currency, d.inventory_method, d.created_at,
      (SELECT count(*)::int FROM acc_entries e WHERE e.dossier_id = d.id AND e.org_id = d.org_id AND e.status = 'proposed') AS proposed,
      (SELECT count(*)::int FROM acc_entries e WHERE e.dossier_id = d.id AND e.org_id = d.org_id AND e.status = 'pending') AS pending,
      (SELECT count(*)::int FROM acc_entries e WHERE e.dossier_id = d.id AND e.org_id = d.org_id AND e.status = 'validated') AS validated,
      (SELECT max(created_at) FROM acc_batches b WHERE b.dossier_id = d.id AND b.org_id = d.org_id) AS last_batch_at
      FROM acc_dossiers d WHERE d.org_id = ? ORDER BY d.updated_at DESC, d.created_at DESC`, org.id)
    return { dossiers }
  })

  app.get('/dossiers/:id', async (request) => {
    const org = orgOf(request, ACC_CAN.read)
    const { id: dossierId } = id.parse(request.params)
    const dossier = await dossierOf(db, org.id, dossierId)
    const batches = await db.all(`SELECT id, period, classification, model, status, created_at, (summary->'operations') AS operations, (summary->'anomalies') AS anomalies
      FROM acc_batches WHERE org_id = ? AND dossier_id = ? ORDER BY created_at DESC LIMIT 20`, org.id, dossierId)
    return { dossier, batches }
  })

  app.get('/dossiers/:id/entries', async (request) => {
    const org = orgOf(request, ACC_CAN.read)
    const { id: dossierId } = id.parse(request.params)
    await dossierOf(db, org.id, dossierId)
    const chart = await loadChart(db, org.id)
    const entries = await listEntries(db, org.id, dossierId)
    return { entries: entries.map(e => ({ ...e, lines: e.lines.map(l => ({ ...l, accountLabel: chart.label(l.account) })) })) }
  })

  app.get('/dossiers/:id/books', async (request) => {
    const org = orgOf(request, ACC_CAN.read)
    const { id: dossierId } = id.parse(request.params)
    const { validated } = z.object({ validated: z.enum(['0', '1']).default('0') }).parse(request.query)
    await dossierOf(db, org.id, dossierId)
    return (await dossierBooks(app, org.id, dossierId, validated === '1')).books
  })

  app.get('/dossiers/:id/dashboard', async (request) => {
    const org = orgOf(request, ACC_CAN.read)
    const { id: dossierId } = id.parse(request.params)
    await dossierOf(db, org.id, dossierId)
    const { books, entries, summary } = await dossierBooks(app, org.id, dossierId)
    const count = (s: string) => entries.filter(e => e.status === s).length
    const batches = await db.get<{ n: number; ops: number }>(`SELECT count(*)::int AS n, COALESCE(sum(jsonb_array_length(summary->'operations')), 0)::int AS ops
      FROM acc_batches WHERE org_id = ? AND dossier_id = ? AND status = 'active'`, org.id, dossierId)
    const anomalies = (summary?.anomalies ?? []) as Array<{ level: string; message: string; opRef: string | null }>
    const opsWithIssues = new Set(anomalies.filter(a => a.level !== 'info' && a.opRef).map(a => a.opRef)).size
    const suspense = books.ledger.filter(a => a.account.startsWith('471')).reduce((s, a) => s + a.closing, 0)
    return {
      currency: books.currency,
      financial: { ...books.kpis, vatNet: books.vat.totals.net },
      production: {
        batches: batches!.n, documents: batches!.ops, processed: batches!.ops, proposed: count('proposed'), validated: count('validated'),
        pending: count('pending'), rejected: count('rejected'), reversed: count('reversed'), withAnomalies: opsWithIssues,
      },
      control: {
        balanced: books.trialBalance.balanced, suspense,
        duplicates: anomalies.filter(a => /dupliqu/i.test(a.message)).length,
        withoutPiece: anomalies.filter(a => /pi[èe]ce justificative/i.test(a.message)).length,
        tax: anomalies.filter(a => /TVA/.test(a.message) && a.level !== 'info').length,
        abnormalBalances: books.controls.filter(c => /Solde anormal/.test(c.message)).length,
      },
      controls: books.controls,
    }
  })

  app.post('/entries/:id/validate', async (request) => {
    const org = orgOf(request, ACC_CAN.validate)
    const { id: entryId } = id.parse(request.params)
    await validateEntry(db, org.id, request.user!.id, entryId)
    return { ok: true }
  })

  app.post('/entries/validate', async (request) => {
    const org = orgOf(request, ACC_CAN.validate)
    const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).strict().parse(request.body)
    const failed: Array<{ id: string; message: string }> = []
    for (const entryId of ids) {
      try { await validateEntry(db, org.id, request.user!.id, entryId) } catch (error) { failed.push({ id: entryId, message: error instanceof Error ? error.message : 'Erreur.' }) }
    }
    return { validated: ids.length - failed.length, failed }
  })

  app.post('/entries/:id/reject', async (request) => {
    const org = orgOf(request, ACC_CAN.validate)
    const { id: entryId } = id.parse(request.params)
    const { reason } = z.object({ reason: z.string().trim().min(2, 'Indiquez le motif du rejet.').max(500) }).strict().parse(request.body)
    await rejectEntry(db, org.id, request.user!.id, entryId, reason)
    return { ok: true }
  })

  app.put('/entries/:id', async (request) => {
    const org = orgOf(request, ACC_CAN.correct)
    const { id: entryId } = id.parse(request.params)
    const body = z.object({
      date: isoDate.nullable().optional(),
      lines: z.array(z.object({ account: z.string().regex(/^\d{1,12}$/, 'Numéro de compte invalide.'), label: z.string().max(300).default(''), debit: cents, credit: cents })
        .passthrough()).min(2).max(60),
    }).strict().parse(request.body)
    const chart = await loadChart(db, org.id)
    await updateEntry(db, chart, org.id, request.user!.id, entryId, { date: body.date, lines: body.lines.map(l => ({ account: l.account, label: l.label, debit: l.debit, credit: l.credit })) })
    return { ok: true }
  })

  app.post('/entries/:id/reverse', async (request) => {
    const org = orgOf(request, ACC_CAN.validate)
    const { id: entryId } = id.parse(request.params)
    const { date } = z.object({ date: isoDate.optional() }).strict().parse(request.body ?? {})
    return { reversal: await reverseEntry(db, org.id, request.user!.id, entryId, date ?? null) }
  })

  app.get('/accounts', async (request) => {
    const org = orgOf(request, ACC_CAN.read)
    const { q } = z.object({ q: z.string().trim().max(80).default('') }).parse(request.query)
    const chart = await loadChart(db, org.id)
    return { accounts: q ? chart.search(q, 25) : chart.all() }
  })

  app.post('/accounts', async (request) => {
    const org = orgOf(request, ACC_CAN.configure)
    const body = z.object({ number: z.string().regex(/^\d{3,12}$/, 'Numéro de 3 à 12 chiffres.'), label: z.string().trim().min(2).max(200) }).strict().parse(request.body)
    const chart = await loadChart(db, org.id)
    if (chart.exists(body.number)) throw badRequest('Ce compte existe déjà.')
    if (!chart.parentOf(body.number)) throw badRequest('Un compte du cabinet doit être un sous-compte d’un compte du plan OHADA (ex. 52101 sous 521).')
    await db.tx(async tx => {
      await tx.run('INSERT INTO acc_accounts (org_id, number, label, source, created_by) VALUES (?, ?, ?, ?, ?)', org.id, body.number, body.label, 'Sous-compte du cabinet', request.user!.id)
      await tx.run("INSERT INTO acc_account_history (org_id, number, action, after, user_id) VALUES (?, ?, 'created', ?, ?)", org.id, body.number, JSON.stringify(body), request.user!.id)
      await audit(tx, { orgId: org.id, userId: request.user!.id }, 'accounting.account_created', 'acc_account', body.number)
    })
    return { ok: true }
  })

  app.get('/tax-rules', async (request) => {
    const org = orgOf(request, ACC_CAN.read)
    return { rules: await db.all('SELECT code, label, kind, rate_bp, valid_from, valid_to, source, verified FROM acc_tax_rules WHERE org_id IS NULL OR org_id = ? ORDER BY code, valid_from', org.id) }
  })

  app.get('/dossiers/:id/export', async (request, reply) => {
    const org = orgOf(request, ACC_CAN.read)
    const { id: dossierId } = id.parse(request.params)
    const { kind, format } = z.object({ kind: z.enum(['journal', 'ledger', 'balance']), format: z.enum(['csv', 'xlsx']) }).parse(request.query)
    const dossier = await dossierOf(db, org.id, dossierId)
    const { books } = await dossierBooks(app, org.id, dossierId)
    const amount = (c: number) => (c / 100).toFixed(2).replace('.', ',')
    let header: string[]
    let rows: Array<Array<string | number>>
    if (kind === 'balance') {
      header = ['Compte', 'Intitulé', 'Ouverture débit', 'Ouverture crédit', 'Mouvements débit', 'Mouvements crédit', 'Solde débiteur', 'Solde créditeur']
      rows = books.trialBalance.rows.map(r => [r.account, r.label, r.openingDebit, r.openingCredit, r.debit, r.credit, r.closingDebit, r.closingCredit])
      const t = books.trialBalance.totals
      rows.push(['', 'TOTAL', t.openingDebit, t.openingCredit, t.debit, t.credit, t.closingDebit, t.closingCredit])
    } else if (kind === 'journal') {
      header = ['Date', 'Journal', 'Pièce', 'Libellé', 'Compte', 'Intitulé', 'Débit', 'Crédit', 'Devise', 'Montant devise', 'Taux', 'Statut']
      rows = books.journals.flatMap(j => j.entries.flatMap(e => e.lines.map(l => [e.date ?? '', `${j.journal} ${JOURNALS[j.journal]}`, e.piece ?? '', e.label, l.account,
        books.ledger.find(a => a.account === l.account)?.label ?? '', l.debit, l.credit, l.currency ?? '', l.foreign ?? '', l.rateMicro ? String(l.rateMicro / 1_000_000).replace('.', ',') : '', e.status])))
    } else {
      header = ['Compte', 'Intitulé', 'Date', 'Journal', 'Pièce', 'Libellé', 'Débit', 'Crédit', 'Solde']
      rows = books.ledger.flatMap(a => [
        [a.account, a.label, '', 'AN', '', 'Solde d’ouverture', a.opening > 0 ? a.opening : 0, a.opening < 0 ? -a.opening : 0, a.opening],
        ...a.lines.map(l => [a.account, a.label, l.date ?? '', l.journal, l.piece ?? '', l.label, l.debit, l.credit, l.balance]),
        [a.account, a.label, '', '', '', 'Solde final', '', '', a.closing],
      ])
    }
    const moneyCols = new Set(kind === 'balance' ? [2, 3, 4, 5, 6, 7] : kind === 'journal' ? [6, 7, 9] : [6, 7, 8])
    const base = `${kind}-${dossier.name.normalize('NFD').replace(/[^\w]+/g, '-').slice(0, 40)}`
    await audit(db, { orgId: org.id, userId: request.user!.id }, 'accounting.exported', 'acc_dossier', dossierId, { kind, format })
    if (format === 'csv') {
      const cell = (v: string | number, i: number) => {
        const s = typeof v === 'number' && moneyCols.has(i) ? amount(v) : String(v)
        // Formula injection is neutralised for spreadsheets opening the file.
        const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s
        return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
      }
      const csv = '\ufeff' + [header, ...rows].map(r => r.map(cell).join(';')).join('\r\n')
      return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${base}.csv"`).send(csv)
    }
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet(kind === 'balance' ? 'Balance' : kind === 'journal' ? 'Journal' : 'Grand livre')
    ws.addRow([`${dossier.name} — ${kind === 'balance' ? 'Balance générale' : kind === 'journal' ? 'Journal' : 'Grand livre'} (${books.currency}) — provisoire`])
    ws.addRow(header).font = { bold: true }
    for (const r of rows) ws.addRow(r.map((v, i) => (typeof v === 'number' && moneyCols.has(i) ? v / 100 : typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : v)))
    for (const i of moneyCols) ws.getColumn(i + 1).numFmt = '#,##0.00'
    ws.columns.forEach(c => { c.width = 16 })
    const buffer = Buffer.from(await wb.xlsx.writeBuffer())
    void formatAmount
    return reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename="${base}.xlsx"`).send(buffer)
  })
}
