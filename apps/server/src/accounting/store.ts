/**
 * Accounting persistence (compta.md §9–11): dossiers, batches, entries and their lines, human decisions.
 * Every query is filtered by org_id. A validated entry is frozen by the database itself (migration 8): it can only be
 * reversed by a contrepassation. Corrections by experts become learned rules for that supplier or client — they never
 * touch the reference chart or a tax rule.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Db } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, HttpError, notFound } from '../errors.js'
import { Chart, REFERENCE_CHART, type Account } from './chart.js'
import type { EngineResult } from './engine.js'
import type { Entry, EntryLine, EntryStatus, Journal } from './types.js'

export interface DossierRow { id: string; name: string; currency: string; inventory_method: string | null; nif: string | null; rccm: string | null; created_at: string }
export interface StoredEntry extends Entry { id: string; batch_id: string | null; op_ref: string; confidence: number | null; reversal_of: string | null; decided_at: string | null; reject_reason: string | null }

export const hashText = (text: string) => createHash('sha256').update(text.replace(/\r\n?/g, '\n').trim()).digest('hex')

/** The reference chart from the database (falls back to the code list), plus the firm's own sub-accounts. */
export async function loadChart(db: Db, orgId: string): Promise<Chart> {
  const rows = await db.all<{ number: string; label: string; org_id: string | null }>('SELECT number, label, org_id FROM acc_accounts WHERE (org_id IS NULL OR org_id = ?) AND active ORDER BY number', orgId)
  const reference: Account[] = rows.filter(r => !r.org_id).map(r => ({ number: r.number, label: r.label }))
  const custom: Account[] = rows.filter(r => r.org_id).map(r => ({ number: r.number, label: r.label }))
  return new Chart(reference.length ? reference : REFERENCE_CHART, custom)
}

export async function findOrCreateDossier(db: Db, orgId: string, userId: string | null, name: string, currency: string, inventoryMethod: string | null): Promise<DossierRow> {
  const existing = await db.get<DossierRow>('SELECT * FROM acc_dossiers WHERE org_id = ? AND lower(name) = lower(?)', orgId, name)
  if (existing) {
    if (inventoryMethod && !existing.inventory_method) await db.run('UPDATE acc_dossiers SET inventory_method = ?, updated_at = now() WHERE id = ? AND org_id = ?', inventoryMethod, existing.id, orgId)
    return existing
  }
  const id = randomUUID()
  await db.run('INSERT INTO acc_dossiers (id, org_id, name, currency, inventory_method, created_by) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', id, orgId, name.slice(0, 200), currency, inventoryMethod, userId)
  return (await db.get<DossierRow>('SELECT * FROM acc_dossiers WHERE org_id = ? AND lower(name) = lower(?)', orgId, name))!
}

export async function dossierOf(db: Db, orgId: string, id: string): Promise<DossierRow> {
  const d = await db.get<DossierRow>('SELECT * FROM acc_dossiers WHERE id = ? AND org_id = ?', id, orgId)
  if (!d) throw notFound('Dossier')
  return d
}

export interface SaveBatchInput {
  orgId: string; userId: string | null; dossierId: string; sessionId: string | null; text: string; period: string | null
  classification: 'model' | 'rules'; model: string | null; engine: EngineResult; summary: Record<string, unknown>
}

/**
 * Stores a processed batch and its entries. The same text sent again replaces the earlier batch's unvalidated
 * proposals; when that batch already has validated entries, the new proposals are kept pending instead (no double posting).
 */
export async function saveBatch(db: Db, input: SaveBatchInput): Promise<{ batchId: string; replaced: number; blockedByValidated: boolean; ids: Map<string, string> }> {
  const hash = hashText(input.text)
  return db.tx(async tx => {
    await tx.run('SELECT 1 FROM acc_dossiers WHERE id = ? AND org_id = ? FOR UPDATE', input.dossierId, input.orgId)
    const previous = await tx.all<{ id: string }>("SELECT id FROM acc_batches WHERE org_id = ? AND dossier_id = ? AND input_hash = ? AND status = 'active'", input.orgId, input.dossierId, hash)
    let replaced = 0
    let blockedByValidated = false
    for (const p of previous) {
      const validated = await tx.get<{ n: number }>("SELECT count(*)::int AS n FROM acc_entries WHERE org_id = ? AND batch_id = ? AND status IN ('validated', 'reversed')", input.orgId, p.id)
      if (validated!.n > 0) { blockedByValidated = true; continue }
      replaced += await tx.run(`UPDATE acc_entries SET status = 'rejected', reject_reason = 'Remplacée par un nouveau traitement du même dossier', updated_at = now()
        WHERE org_id = ? AND batch_id = ? AND status IN ('proposed', 'pending')`, input.orgId, p.id)
      await tx.run("UPDATE acc_batches SET status = 'superseded' WHERE id = ? AND org_id = ?", p.id, input.orgId)
    }
    const batchId = randomUUID()
    await tx.run(`INSERT INTO acc_batches (id, org_id, dossier_id, session_id, input_hash, input, period, classification, model, summary, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, batchId, input.orgId, input.dossierId, input.sessionId, hash, input.text, input.period,
    input.classification, input.model, JSON.stringify(input.summary), input.userId)
    const ids = new Map<string, string>()
    for (const e of input.engine.entries) {
      if (blockedByValidated && e.status === 'proposed') { e.status = 'pending'; e.notes.push('En attente : ce dossier a déjà des écritures validées pour le même texte (risque de double comptabilisation).') }
      const id = randomUUID()
      ids.set(e.key, id)
      await tx.run(`INSERT INTO acc_entries (id, org_id, dossier_id, batch_id, op_ref, entry_date, journal, piece, label, status, confidence, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, input.orgId, input.dossierId, batchId, e.opRef, e.date, e.journal, e.piece, e.label.slice(0, 500), e.status,
      input.engine.confidence[e.opRef]?.score ?? null, JSON.stringify(e.notes), input.userId)
      await insertLines(tx, input.orgId, id, e.lines)
    }
    await audit(tx, { orgId: input.orgId, userId: input.userId }, 'accounting.batch_processed', 'acc_batch', batchId, {
      dossier: input.dossierId, entries: input.engine.entries.length, classification: input.classification, replaced,
    })
    return { batchId, replaced, blockedByValidated, ids }
  })
}

async function insertLines(db: Db, orgId: string, entryId: string, lines: EntryLine[]): Promise<void> {
  let n = 0
  for (const l of lines) {
    await db.run(`INSERT INTO acc_entry_lines (org_id, entry_id, line_no, account, label, debit_cents, credit_cents, currency, foreign_cents, rate_micro)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, orgId, entryId, ++n, l.account, l.label.slice(0, 300), l.debit, l.credit, l.currency ?? null, l.foreign ?? null, l.rateMicro ?? null)
  }
}

interface EntryRow { id: string; batch_id: string | null; op_ref: string; entry_date: string | null; journal: Journal; piece: string | null; label: string; status: EntryStatus; confidence: number | null; notes: string[]; reversal_of: string | null; decided_at: string | null; reject_reason: string | null }
interface LineRow { entry_id: string; account: string; label: string; debit_cents: string | number; credit_cents: string | number; currency: string | null; foreign_cents: string | number | null; rate_micro: string | number | null }

const toDate = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d === null || d === undefined ? null : String(d).slice(0, 10))

export async function listEntries(db: Db, orgId: string, dossierId: string, where: { status?: EntryStatus; batchId?: string } = {}): Promise<StoredEntry[]> {
  const rows = await db.all<EntryRow>(`SELECT id, batch_id, op_ref, entry_date, journal, piece, label, status, confidence, notes, reversal_of, decided_at, reject_reason
    FROM acc_entries WHERE org_id = ? AND dossier_id = ? AND (?::text IS NULL OR status = ?::text) AND (?::uuid IS NULL OR batch_id = ?::uuid)
    ORDER BY entry_date NULLS LAST, created_at, id`, orgId, dossierId, where.status ?? null, where.status ?? null, where.batchId ?? null, where.batchId ?? null)
  if (!rows.length) return []
  const lines = await db.all<LineRow>(`SELECT entry_id, account, label, debit_cents, credit_cents, currency, foreign_cents, rate_micro FROM acc_entry_lines
    WHERE org_id = ? AND entry_id = ANY(?::uuid[]) ORDER BY entry_id, line_no`, orgId, rows.map(r => r.id))
  const byEntry = new Map<string, EntryLine[]>()
  for (const l of lines) {
    const list = byEntry.get(l.entry_id) ?? []
    list.push({
      account: l.account, label: l.label, debit: Number(l.debit_cents), credit: Number(l.credit_cents),
      ...(l.currency ? { currency: l.currency, foreign: Number(l.foreign_cents), rateMicro: Number(l.rate_micro) } : {}),
    })
    byEntry.set(l.entry_id, list)
  }
  return rows.map(r => ({
    id: r.id, key: r.id, batch_id: r.batch_id, op_ref: r.op_ref, opRef: r.op_ref, date: toDate(r.entry_date), journal: r.journal, piece: r.piece, label: r.label,
    status: r.status, confidence: r.confidence, notes: r.notes, reversal_of: r.reversal_of, decided_at: r.decided_at, reject_reason: r.reject_reason,
    lines: byEntry.get(r.id) ?? [],
  }))
}

async function entryOf(db: Db, orgId: string, id: string): Promise<{ id: string; dossier_id: string; batch_id: string | null; op_ref: string; status: EntryStatus; journal: Journal; label: string; piece: string | null; entry_date: string | null }> {
  const e = await db.get<{ id: string; dossier_id: string; batch_id: string | null; op_ref: string; status: EntryStatus; journal: Journal; label: string; piece: string | null; entry_date: string | null }>(
    'SELECT id, dossier_id, batch_id, op_ref, status, journal, label, piece, entry_date FROM acc_entries WHERE id = ? AND org_id = ?', id, orgId)
  if (!e) throw notFound('Écriture')
  return e
}

const conflict = (message: string) => new HttpError(409, 'conflict', message)

export async function validateEntry(db: Db, orgId: string, userId: string, id: string): Promise<void> {
  const e = await entryOf(db, orgId, id)
  if (e.status === 'validated') return
  if (e.status !== 'proposed') throw conflict(e.status === 'pending' ? 'Écriture en attente : complétez-la ou corrigez-la avant de la valider.' : 'Cette écriture ne peut plus être validée.')
  try {
    await db.run("UPDATE acc_entries SET status = 'validated', decided_by = ?, decided_at = now(), updated_at = now() WHERE id = ? AND org_id = ?", userId, id, orgId)
  } catch (error) {
    throw badRequest(/unbalanced/.test(String(error)) ? 'Écriture déséquilibrée : validation impossible.' : /without date/.test(String(error)) ? 'Écriture sans date : validation impossible.' : 'Validation impossible.')
  }
  await audit(db, { orgId, userId }, 'accounting.entry_validated', 'acc_entry', id)
}

export async function rejectEntry(db: Db, orgId: string, userId: string, id: string, reason: string): Promise<void> {
  const e = await entryOf(db, orgId, id)
  if (!['proposed', 'pending'].includes(e.status)) throw conflict('Seule une proposition non validée peut être rejetée. Une écriture validée se contrepasse.')
  await db.run("UPDATE acc_entries SET status = 'rejected', reject_reason = ?, decided_by = ?, decided_at = now(), updated_at = now() WHERE id = ? AND org_id = ?", reason.slice(0, 500), userId, id, orgId)
  await audit(db, { orgId, userId }, 'accounting.entry_rejected', 'acc_entry', id, { reason: reason.slice(0, 200) })
}

/** A person's correction of a proposal: balanced, known accounts, and the change of account remembered for that party. */
export async function updateEntry(db: Db, chart: Chart, orgId: string, userId: string, id: string, change: { date?: string | null; lines: EntryLine[] }): Promise<void> {
  const e = await entryOf(db, orgId, id)
  if (!['proposed', 'pending'].includes(e.status)) throw conflict('Écriture validée ou rejetée : aucune modification possible. Contrepassez-la pour la corriger.')
  const lines = change.lines.filter(l => l.debit || l.credit)
  if (lines.length < 2) throw badRequest('Une écriture compte au moins deux lignes.')
  for (const l of lines) {
    if (!chart.resolvable(l.account)) throw badRequest(`Compte ${l.account} inconnu du plan comptable.`)
    if (l.debit < 0 || l.credit < 0 || (l.debit && l.credit)) throw badRequest('Chaque ligne porte un montant soit au débit, soit au crédit.')
  }
  const d = lines.reduce((s, l) => s + l.debit, 0)
  const c = lines.reduce((s, l) => s + l.credit, 0)
  if (d !== c) throw badRequest(`Écriture déséquilibrée : débit ${d / 100} ≠ crédit ${c / 100}.`)
  const before = (await listEntries(db, orgId, e.dossier_id)).find(x => x.id === id)!
  await db.tx(async tx => {
    await tx.run('DELETE FROM acc_entry_lines WHERE entry_id = ? AND org_id = ?', id, orgId)
    await insertLines(tx, orgId, id, lines)
    const date = change.date === undefined ? e.entry_date : change.date
    // A corrected pending entry becomes a proposal again once it is dated: the person reviewed it.
    await tx.run(`UPDATE acc_entries SET entry_date = ?, status = CASE WHEN ?::date IS NULL THEN 'pending' ELSE 'proposed' END,
      notes = notes || ?::jsonb, updated_at = now() WHERE id = ? AND org_id = ?`, date, date, JSON.stringify([`Corrigée par une personne le ${new Date().toISOString().slice(0, 10)}.`]), id, orgId)
    await learnFromCorrection(tx, orgId, userId, e, before.lines, lines)
    await audit(tx, { orgId, userId }, 'accounting.entry_corrected', 'acc_entry', id, {
      before: before.lines.map(l => [l.account, l.debit, l.credit]), after: lines.map(l => [l.account, l.debit, l.credit]),
    })
  })
}

async function learnFromCorrection(db: Db, orgId: string, userId: string, e: { id: string; batch_id: string | null; op_ref: string }, before: EntryLine[], after: EntryLine[]): Promise<void> {
  if (!e.batch_id) return
  const summary = await db.get<{ summary: { operations?: Array<{ ref: string; counterparty: string | null }> } }>('SELECT summary FROM acc_batches WHERE id = ? AND org_id = ?', e.batch_id, orgId)
  const counterparty = summary?.summary.operations?.find(o => o.ref === e.op_ref)?.counterparty
  if (!counterparty) return
  for (const [role, re] of [['charge', /^6/], ['produit', /^7/], ['immobilisation', /^2[1-4]/]] as const) {
    const old = before.find(l => re.test(l.account))
    const now = after.find(l => re.test(l.account))
    if (old && now && old.account !== now.account) {
      await db.run(`INSERT INTO acc_learned_rules (org_id, counterparty, role, account, from_entry, created_by) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (org_id, lower(counterparty), role) DO UPDATE SET account = excluded.account, from_entry = excluded.from_entry, created_by = excluded.created_by, created_at = now()`,
      orgId, counterparty, role, now.account, e.id, userId)
    }
  }
}

export async function learnedRules(db: Db, orgId: string): Promise<Array<{ counterparty: string; role: 'charge' | 'produit' | 'immobilisation'; account: string }>> {
  return db.all('SELECT counterparty, role, account FROM acc_learned_rules WHERE org_id = ?', orgId)
}

/** Contrepassation: a new validated entry with debit and credit swapped; the original becomes "reversed". */
export async function reverseEntry(db: Db, orgId: string, userId: string, id: string, date: string | null): Promise<string> {
  const e = await entryOf(db, orgId, id)
  if (e.status !== 'validated') throw conflict('Seule une écriture validée se contrepasse. Une proposition se corrige ou se rejette.')
  const original = (await listEntries(db, orgId, e.dossier_id)).find(x => x.id === id)!
  const reversalId = randomUUID()
  await db.tx(async tx => {
    await tx.run(`INSERT INTO acc_entries (id, org_id, dossier_id, batch_id, op_ref, entry_date, journal, piece, label, status, notes, reversal_of, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?)`, reversalId, orgId, e.dossier_id, e.batch_id, e.op_ref, date ?? new Date().toISOString().slice(0, 10), e.journal, e.piece,
    `Contrepassation : ${e.label}`.slice(0, 500), JSON.stringify([`Contrepasse l'écriture ${id.slice(0, 8)}.`]), id, userId)
    await insertLines(tx, orgId, reversalId, original.lines.map(l => ({ ...l, debit: l.credit, credit: l.debit, label: `Contrepassation ${l.label}`.slice(0, 300) })))
    await tx.run("UPDATE acc_entries SET status = 'validated', decided_by = ?, decided_at = now() WHERE id = ? AND org_id = ?", userId, reversalId, orgId)
    await tx.run("UPDATE acc_entries SET status = 'reversed', updated_at = now() WHERE id = ? AND org_id = ?", id, orgId)
    await audit(tx, { orgId, userId }, 'accounting.entry_reversed', 'acc_entry', id, { reversal: reversalId })
  })
  return reversalId
}

/** The most recent active batch's summary: fixed assets, stocks, payroll and open items for the reports. */
export async function latestSummary(db: Db, orgId: string, dossierId: string): Promise<Record<string, unknown> | null> {
  const row = await db.get<{ summary: Record<string, unknown> }>("SELECT summary FROM acc_batches WHERE org_id = ? AND dossier_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1", orgId, dossierId)
  return row?.summary ?? null
}
