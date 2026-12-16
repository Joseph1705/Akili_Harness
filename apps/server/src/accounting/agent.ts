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
import { aiSettings } from '../ai/router.js'
import { startRun } from '../ai/runs.js'
import { classifyByRules, mergeClassification, type ModelOpinion } from './classify.js'
import { askDecider, DeciderUnavailable } from './decider.js'
import { buildEntries } from './engine.js'
import { buildBooks } from './ledger.js'
import { formatAmount } from './money.js'
import { looksLikeAccounting, parseDossier } from './parse.js'
import { buildReport, summaryText, type Report } from './report.js'
import { findOrCreateDossier, latestSummary, learnedRules, listEntries, loadChart, saveBatch } from './store.js'
import type { Classified } from './types.js'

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

  const dossier = parseDossier(text)
  if (!dossier.operations.length && !dossier.opening.length) return { text: HELP }
  const chart = await loadChart(db, input.org.id)
  const rules = new Map(dossier.operations.map(op => [op.ref, classifyByRules(op)]))

  // The decision model, when the organization allowed it; otherwise the rules alone, said plainly.
  let opinions: Map<string, ModelOpinion> | null = null
  let model: string | null = null
  let modelNotice: string | null = null
  const access = await deciderAccess(app, input.org.id)
  if (access.allowed) {
    const run = await startRun(db, { orgId: input.org.id, userId: input.user.id, agentId: input.agentId, sessionId: input.sessionId, purpose: 'accounting' })
    const pseudo = await pseudonymizerFor(db, input.org.id)
    const started = Date.now()
    try {
      const out = await askDecider(app.deps.config.ai.decider!, dossier.operations, rules, s => pseudo.mask(s))
      opinions = out.opinions
      model = out.model
      run.addUsage(out.model, 'openrouter', { inputTokens: out.usage.inputTokens, outputTokens: out.usage.outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 })
      for (const a of out.attempts.slice(0, -1)) await run.step('fallback', `openrouter/${a.model}`, 'error', { status: a.status, error: a.error })
      await run.step('model', `openrouter/${out.model}`, 'ok', { questions: dossier.operations.length, input_tokens: out.usage.inputTokens }, Date.now() - started)
      await run.finish({ status: 'ok', provider: 'openrouter', model: out.model, request: pseudo.mask(`Classement de ${dossier.operations.length} opération(s)`), response: `${out.opinions.size} avis` })
    } catch (error) {
      modelNotice = error instanceof DeciderUnavailable ? `${error.message} Classement par les règles seules.` : 'Modèle de décision en erreur. Classement par les règles seules.'
      await run.step('model', 'openrouter/decisions', 'error', { message: error instanceof Error ? error.message : String(error) }, Date.now() - started)
      await run.finish({ status: 'error', provider: 'openrouter', error: error instanceof Error ? error.message : String(error) })
      if (!(error instanceof DeciderUnavailable)) app.log.error({ err: String(error) }, 'decider failed')
    }
  } else modelNotice = access.reason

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

  const report = buildReport(dossier, classified, engine, books, chart, { dossierId: stored.id, batchId: saved.batchId, classification: opinions ? 'model' : 'rules', model, modelNotice })
  const extra: string[] = []
  if (saved.replaced) extra.push(`Ce dossier avait déjà été traité : ${saved.replaced} proposition(s) non validée(s) remplacée(s) par ce nouveau traitement.`)
  if (saved.blockedByValidated) extra.push('Ce même texte a déjà des écritures validées : les nouvelles propositions sont mises en attente pour éviter une double comptabilisation.')
  return {
    text: summaryText(report, extra), report,
    items: [{ label: 'Valider les écritures', value: `Dossier « ${stored.name} »`, href: `/comptabilite?dossier=${stored.id}` }],
    ...(model ? { model } : {}),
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
