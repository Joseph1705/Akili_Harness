/**
 * The OHADA accounting agent (compta.md, option B): a specialised agent of its own pack, reached from the main chat,
 * using the platform's common services — AI settings and consent (rule 5), pseudonymisation, run traces, roles,
 * audit log, database. Pipeline for a message:
 *   read (parse.ts, code) → classify (rules + decision model when allowed) → post (engine.ts, code)
 *   → learned corrections of the firm → books (ledger.ts, code) → store as proposals → report.
 * The model proposes a classification; the code decides and computes everything; a person validates (rule 6).
 */
import type { FastifyInstance } from 'fastify'
import type { OrgContext, User } from '../auth/context.js'
import { consentState } from '../orgs/consents.js'
import { pseudonymizerFor } from '../ai/pseudonymize.js'
import { aiAccess, aiSettings, generate } from '../ai/router.js'
import { PLATFORM_RULES } from '../ai/prompts.js'
import { startRun } from '../ai/runs.js'
import { classifyAllByRules, mergeClassification, type ModelOpinion } from './classify.js'
import { askDecider, DeciderUnavailable } from './decider.js'
import { buildEntries } from './engine.js'
import { buildBooks } from './ledger.js'
import { formatAmount } from './money.js'
import { looksLikeAccounting, parseDossier } from './parse.js'
import { checkedReading, DOSSIER_SCHEMA, mergeReadings, READER_INSTRUCTIONS, readerReason, type MergeReport } from './reader.js'
import { buildReport, summaryText, type Report } from './report.js'
import { findOrCreateDossier, latestSummary, learnedRules, listEntries, loadChart, saveBatch } from './store.js'
import type { Classified, ParsedDossier } from './types.js'

export const ACCOUNTING_PACK = 'comptabilite-ohada'

export const ACCOUNTING_COMMANDS = [
  { cmd: '/aide', desc: 'Ce que sait faire l’agent comptable' },
  { cmd: '/balance', desc: 'Balance provisoire du dossier de cette session' },
  { cmd: '/tva', desc: 'Situation de TVA du dossier de cette session' },
]

export interface AccountingReply { text: string; items?: Array<{ label: string; value: string; href?: string }>; report?: Report; model?: string }

const HELP = [
  'Je suis l’agent comptable SYSCOHADA (RDC). Collez ici un dossier comptable (balance d’ouverture, taux de change, opérations du mois) ou une seule opération, par exemple :',
  '« Achat de fournitures de bureau pour 116 USD TTC le 12/03/2026, TVA 16 %, payé en espèces. »',
  'Je lis les montants, classe chaque opération, propose les écritures en partie double et produis journal, grand livre, balance, TVA, stocks, immobilisations, paie, états financiers et contrôle interne.',
  'Tous les calculs sont faits par le code ; les écritures restent des propositions jusqu’à la validation de l’expert-comptable (écran Comptabilité).',
].join('\n')

/** Whether the decision model may be asked for this organization, and why not otherwise (rule 5). */
async function deciderAccess(app: FastifyInstance, orgId: string): Promise<{ allowed: boolean; reason: string | null }> {
  if (!app.deps.config.ai.decider) return { allowed: false, reason: 'aucun modèle de décision n’est configuré sur le serveur' }
  const settings = await aiSettings(app.deps.db, orgId)
  if (!settings.enabled) return { allowed: false, reason: 'l’IA est désactivée pour votre organisation (Paramètres › Intelligence artificielle)' }
  if (!settings.use_for_chat) return { allowed: false, reason: 'l’assistant IA est désactivé pour votre organisation' }
  if (settings.mode === 'local') return { allowed: false, reason: 'le mode « local » exclut les modèles externes' }
  if (!(await consentState(app.deps.db, orgId)).external_model) return { allowed: false, reason: 'le consentement à l’envoi de données pseudonymisées à un modèle externe n’est pas donné' }
  return { allowed: true, reason: null }
}

async function sessionDossier(app: FastifyInstance, orgId: string, sessionId: string): Promise<{ id: string; name: string } | null> {
  return (await app.deps.db.get<{ id: string; name: string }>(`SELECT d.id, d.name FROM acc_batches b JOIN acc_dossiers d ON d.id = b.dossier_id AND d.org_id = b.org_id
    WHERE b.org_id = ? AND b.session_id = ? ORDER BY b.created_at DESC LIMIT 1`, orgId, sessionId)) ?? null
}

export async function answerAccounting(app: FastifyInstance, input: { org: OrgContext; user: User; sessionId: string; agentId: string | null; text: string }): Promise<AccountingReply> {
  const { db } = app.deps
  const text = input.text.trim()
  const command = text.split(/\s+/)[0]!.toLowerCase()
  if (command === '/aide') return { text: HELP, items: ACCOUNTING_COMMANDS.map(c => ({ label: c.cmd, value: c.desc })) }
  if (command === '/balance' || command === '/tva') {
    const d = await sessionDossier(app, input.org.id, input.sessionId)
    if (!d) return { text: 'Aucun dossier traité dans cette session pour l’instant. Collez d’abord un dossier ou une opération.' }
    const { books } = await dossierBooks(app, input.org.id, d.id)
    const money = (c: number) => `${formatAmount(c)} ${books.currency}`
    if (command === '/tva') {
      const v = books.vat.totals
      return { text: `TVA du dossier « ${d.name} » (écritures proposées et validées) :`, items: [
        { label: 'TVA collectée', value: money(v.collected) }, { label: 'TVA déductible sur achats et services', value: money(v.deductiblePurchases) },
        { label: 'TVA déductible sur immobilisations', value: money(v.deductibleAssets) }, { label: v.net >= 0 ? 'TVA nette due' : 'Crédit de TVA', value: money(Math.abs(v.net)) },
      ] }
    }
    return { text: `Balance provisoire du dossier « ${d.name} » (${books.trialBalance.balanced ? 'équilibrée' : 'DÉSÉQUILIBRÉE'}) :`, items: [
      ...books.trialBalance.rows.map(r => ({ label: `${r.account} ${r.label}`, value: r.closingDebit ? `D ${money(r.closingDebit)}` : `C ${money(r.closingCredit)}` })),
      { label: 'Totaux', value: `${money(books.trialBalance.totals.closingDebit)} / ${money(books.trialBalance.totals.closingCredit)}`, href: '/comptabilite' },
    ] }
  }
  if (!looksLikeAccounting(text)) return { text: HELP, items: ACCOUNTING_COMMANDS.map(c => ({ label: c.cmd, value: c.desc })) }

  const parsed = parseDossier(text)
  if (!parsed.operations.length && !parsed.opening.length) return { text: HELP }
  const chart = await loadChart(db, input.org.id)
  const pseudo = await pseudonymizerFor(db, input.org.id)
  const run = await startRun(db, { orgId: input.org.id, userId: input.user.id, agentId: input.agentId, sessionId: input.sessionId, purpose: 'accounting' })
  let reader: ReaderOutcome = { dossier: parsed, model: null, notice: null, report: null }
  let decided: DeciderOutcomeView = { opinions: null, model: null, notice: null }
  try {
    // The reading model (eyes) and the decision model (judgment) work together; the code checks and computes.
    // When the code already split the operations, both run at once; otherwise the reader splits first.
    const blob = parsed.structure === 'single'
    if (blob) {
      reader = await readDossier(app, input.org.id, text, parsed, run, pseudo)
      decided = await decide(app, input.org.id, reader.dossier, run, pseudo)
    } else {
      ;[reader, decided] = await Promise.all([readDossier(app, input.org.id, text, parsed, run, pseudo), decide(app, input.org.id, parsed, run, pseudo)])
    }
    await run.finish({
      status: reader.model || decided.model ? 'ok' : 'blocked', provider: 'openrouter', model: [reader.model, decided.model].filter(Boolean).join(' + ') || null,
      request: pseudo.mask(`Lecture et classement de ${reader.dossier.operations.length} opération(s)`), response: `${reader.report?.filled.length ?? 0} complément(s), ${decided.opinions?.size ?? 0} avis`,
    })
  } catch (error) {
    await run.finish({ status: 'error', error: error instanceof Error ? error.message : String(error) })
    throw error
  }
  const dossier = reader.dossier
  const rules = classifyAllByRules(dossier.operations)
  const opinions = decided.opinions
  const model = decided.model
  const modelNotice = decided.notice

  const classified: Classified[] = dossier.operations.map(op => mergeClassification(op, rules.get(op.ref)!, opinions ? (opinions.get(op.ref) ?? null) : null))
  const engine = buildEntries({ dossier, classified, chart })

  // The firm's earlier corrections for the same supplier or client (never a change to the reference chart).
  const learned = await learnedRules(db, input.org.id)
  if (learned.length) {
    for (const e of engine.entries) {
      const party = classified.find(c => c.op.ref === e.opRef)?.op.counterparty?.toLowerCase()
      if (!party) continue
      for (const rule of learned.filter(r => r.counterparty.toLowerCase() === party)) {
        const line = rule.role === 'charge' ? e.lines.find(l => /^6/.test(l.account) && l.debit > 0)
          : rule.role === 'produit' ? e.lines.find(l => /^7/.test(l.account) && l.credit > 0)
            : e.lines.find(l => /^2[1-4]/.test(l.account) && l.debit > 0)
        if (line && line.account !== rule.account && chart.resolvable(rule.account)) {
          e.notes.push(`Compte ${rule.account} au lieu de ${line.account} : règle apprise d’une correction précédente du cabinet pour ${rule.counterparty}.`)
          line.account = rule.account
        }
      }
    }
  }
  const books = buildBooks(engine, chart)

  const name = dossier.company ?? (await sessionDossier(app, input.org.id, input.sessionId))?.name ?? 'Opérations saisies dans le chat'
  const stored = await findOrCreateDossier(db, input.org.id, input.user.id, name, dossier.currency, dossier.inventoryMethod)
  const summary = {
    operations: classified.map(c => ({ ref: c.op.ref, title: c.op.title, counterparty: c.op.counterparty, piece: c.op.piece, type: c.type, nature: c.nature, agreed: c.agreed })),
    assets: engine.assets, stocks: engine.stocks, payroll: engine.payroll, openItems: engine.openItems, confidence: engine.confidence,
    anomalies: engine.anomalies, rates: engine.rates, periodStart: engine.periodStart, periodEnd: engine.periodEnd,
  }
  const saved = await saveBatch(db, {
    orgId: input.org.id, userId: input.user.id, dossierId: stored.id, sessionId: input.sessionId, text,
    period: engine.periodStart?.slice(0, 7) ?? null, classification: opinions ? 'model' : 'rules', model, engine, summary,
  })
  await db.run('UPDATE agents SET last_action_at = now() WHERE id = ? AND org_id = ?', input.agentId, input.org.id)

  const report = buildReport(dossier, classified, engine, books, chart, {
    dossierId: stored.id, batchId: saved.batchId, classification: opinions ? 'model' : 'rules', model, modelNotice,
    reader: { model: reader.model, notice: reader.notice, filled: reader.report?.filled.length ?? 0, rejected: reader.report?.rejected.length ?? 0, split: reader.report?.modelOperations ?? false },
  })
  const extra: string[] = []
  if (saved.replaced) extra.push(`Ce dossier avait déjà été traité : ${saved.replaced} proposition(s) non validée(s) remplacée(s) par ce nouveau traitement.`)
  if (saved.blockedByValidated) extra.push('Ce même texte a déjà des écritures validées : les nouvelles propositions sont mises en attente pour éviter une double comptabilisation.')
  return {
    text: summaryText(report, extra), report,
    items: [{ label: 'Valider les écritures', value: `Dossier « ${stored.name} »`, href: `/comptabilite?dossier=${stored.id}` }],
    ...(model ? { model } : {}),
  }
}


interface ReaderOutcome { dossier: ParsedDossier; model: string | null; notice: string | null; report: MergeReport | null }
interface DeciderOutcomeView { opinions: Map<string, ModelOpinion> | null; model: string | null; notice: string | null }
type Run = Awaited<ReturnType<typeof startRun>>
type Pseudo = Awaited<ReturnType<typeof pseudonymizerFor>>

/**
 * The reading model: a structured reading of the text, every value checked against it (reader.ts), merged into the
 * code's reading. Only with AI enabled, consent and a generative model configured (rule 5); pseudonymised text only.
 */
async function readDossier(app: FastifyInstance, orgId: string, text: string, parsed: ParsedDossier, run: Run, pseudo: Pseudo): Promise<ReaderOutcome> {
  const reason = readerReason(parsed, text)
  if (!reason) return { dossier: parsed, model: null, notice: 'le code a tout lu, modèle de lecture non sollicité', report: null }
  const access = await aiAccess(app, orgId, 'extraction')
  if (!access.allowed) return { dossier: parsed, model: null, notice: access.reason, report: null }
  const started = Date.now()
  try {
    const { response, model } = await generate(app, access, orgId, run, 'heavy', (m, external) => ({
      model: m, system: `${PLATFORM_RULES}\n\n${READER_INSTRUCTIONS}`, maxTokens: 12_000, effort: 'low', jsonSchema: DOSSIER_SCHEMA,
      messages: [{ role: 'user', content: [{ type: 'text', text: `<dossier>\n${external ? pseudo.mask(text) : text}\n</dossier>\n\nRestitue ce dossier en JSON.` }] }],
    }))
    const raw = pseudo.unmaskDeep(JSON.parse(response.text.replace(/^[\s\S]*?(\{[\s\S]*\})[\s\S]*$/, '$1')) as unknown)
    const { dossier: modelReading, check } = checkedReading(raw, text, parsed.currency)
    const { dossier, report } = mergeReadings(parsed, modelReading, check.rejected)
    const notes = [...(dossier.notes ?? [])]
    if (report.filled.length) notes.push({ opRef: null, message: `Modèle de lecture ${model} : ${report.filled.join(' ; ')} (chaque valeur retrouvée dans le texte).` })
    else notes.push({ opRef: null, message: `Modèle de lecture ${model} : lecture du code confirmée, rien à compléter.` })
    if (report.rejected.length) notes.push({ opRef: null, message: `Valeurs proposées par le modèle de lecture et rejetées car absentes du texte : ${report.rejected.slice(0, 12).join(' ; ')}${report.rejected.length > 12 ? '…' : ''}.` })
    dossier.notes = notes
    dossier.warnings = [...dossier.warnings, ...report.divergences]
    await run.step('tool', 'lecture du dossier', 'ok', { reason, filled: report.filled.length, rejected: report.rejected.length, divergences: report.divergences.length, split: report.modelOperations }, Date.now() - started)
    return { dossier, model, notice: null, report }
  } catch (error) {
    const message = error instanceof SyntaxError ? 'réponse du modèle de lecture illisible (JSON invalide)' : error instanceof Error ? error.message : String(error)
    await run.step('tool', 'lecture du dossier', 'error', { message }, Date.now() - started)
    return { dossier: { ...parsed, notes: [...(parsed.notes ?? []), { opRef: null, message: `Modèle de lecture indisponible (${message}) : lecture par le code seul.` }] }, model: null, notice: message, report: null }
  }
}

/** The decision model's opinion on each operation, or why it was not asked. */
async function decide(app: FastifyInstance, orgId: string, dossier: ParsedDossier, run: Run, pseudo: Pseudo): Promise<DeciderOutcomeView> {
  const access = await deciderAccess(app, orgId)
  if (!access.allowed) return { opinions: null, model: null, notice: access.reason }
  const started = Date.now()
  try {
    const out = await askDecider(app.deps.config.ai.decider!, dossier.operations, classifyAllByRules(dossier.operations), s => pseudo.mask(s))
    run.addUsage(out.model, 'openrouter', { inputTokens: out.usage.inputTokens, outputTokens: out.usage.outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 })
    for (const a of out.attempts.slice(0, -1)) await run.step('fallback', `openrouter/${a.model}`, 'error', { status: a.status, error: a.error })
    await run.step('model', `openrouter/${out.model}`, 'ok', { questions: dossier.operations.length, input_tokens: out.usage.inputTokens }, Date.now() - started)
    return { opinions: out.opinions, model: out.model, notice: null }
  } catch (error) {
    await run.step('model', 'openrouter/decisions', 'error', { message: error instanceof Error ? error.message : String(error) }, Date.now() - started)
    if (!(error instanceof DeciderUnavailable)) app.log.error({ err: String(error) }, 'decider failed')
    return { opinions: null, model: null, notice: error instanceof DeciderUnavailable ? `${error.message} Classement par les règles seules.` : 'Modèle de décision en erreur. Classement par les règles seules.' }
  }
}

/** Books of a whole dossier from the stored entries (proposals and validated, or validated only). */
export async function dossierBooks(app: FastifyInstance, orgId: string, dossierId: string, validatedOnly = false) {
  const { db } = app.deps
  const chart = await loadChart(db, orgId)
  const entries = await listEntries(db, orgId, dossierId)
  const summary = (await latestSummary(db, orgId, dossierId)) as Record<string, any> | null
  const currency = (await db.get<{ currency: string }>('SELECT currency FROM acc_dossiers WHERE id = ? AND org_id = ?', dossierId, orgId))?.currency ?? 'CDF'
  const engine = {
    currency, periodStart: summary?.periodStart ?? null, periodEnd: summary?.periodEnd ?? null, entries, anomalies: [], confidence: summary?.confidence ?? {},
    assets: summary?.assets ?? [], stocks: summary?.stocks ?? [], payroll: summary?.payroll ?? null, openItems: summary?.openItems ?? [], rates: summary?.rates ?? [],
  }
  return { books: buildBooks(engine, chart, { validatedOnly }), entries, chart, summary }
}
