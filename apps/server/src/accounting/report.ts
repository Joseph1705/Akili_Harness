/**
 * The report shown in the chat and on the accounting screen (test.md part D): every table comes from the engine and
 * the ledger; the management commentary is written by rules from those figures. Nothing here is written by a model.
 */
import { CHART_SOURCE, type Chart } from './chart.js'
import { NATURES, OP_TYPES } from './classify.js'
import type { EngineResult } from './engine.js'
import type { Books } from './ledger.js'
import { formatAmount, formatRate } from './money.js'
import { JOURNALS, type Anomaly, type Classified, type ParsedDossier } from './types.js'

export interface ReportMeta {
  dossierId: string | null
  batchId: string | null
  classification: 'model' | 'rules'
  model: string | null
  modelNotice: string | null
  /** The reading model's contribution: fields filled (checked against the text), values rejected, operations split. */
  reader?: { model: string | null; notice: string | null; filled: number; rejected: number; split: boolean }
}

export type Report = ReturnType<typeof buildReport>

export function buildReport(dossier: ParsedDossier, classified: Classified[], engine: EngineResult, books: Books, chart: Chart, meta: ReportMeta) {
  const cur = engine.currency
  const money = (c: number) => `${formatAmount(c)} ${cur}`
  const period = dossier.period
    ? new Date(Date.UTC(dossier.period.year, dossier.period.month - 1, 1)).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : null
  const anomalies: Anomaly[] = [...engine.anomalies, ...books.controls]
  const k = books.kpis

  const operations = classified.map(c => ({
    ref: c.op.ref, title: c.op.title, date: c.op.date, piece: c.op.piece, counterparty: c.op.counterparty,
    type: c.type, typeLabel: OP_TYPES[c.type], nature: c.nature, natureLabel: NATURES[c.nature],
    rules: c.rules.type, model: c.model?.type ?? null, modelProbability: c.model?.typeProbability ?? null, agreed: c.agreed,
    confidence: engine.confidence[c.op.ref] ?? null,
    entries: engine.entries.filter(e => e.opRef === c.op.ref).length,
    status: engine.entries.some(e => e.opRef === c.op.ref && e.status === 'pending') ? 'pending'
      : engine.entries.some(e => e.opRef === c.op.ref) ? 'proposed' : 'not_posted',
  }))

  // Management report: risks and recommendations from the figures, by rules.
  const risks: string[] = []
  const recommendations: string[] = []
  if (books.vat.totals.net < 0) {
    risks.push(`Crédit de TVA de ${money(-books.vat.totals.net)} : trésorerie immobilisée auprès de l'État tant qu'il n'est pas imputé ou remboursé.`)
    recommendations.push('Déclarer le crédit de TVA à la DGI dans les délais et conserver les factures conformes qui le justifient (immobilisations comprises).')
  } else if (books.vat.totals.net > 0) {
    risks.push(`TVA nette due de ${money(books.vat.totals.net)} à déclarer et payer à l'échéance.`)
  }
  const fxOpen = books.controls.filter(c => /latent/.test(c.message))
  if (fxOpen.length) {
    risks.push(`Exposition au risque de change : ${fxOpen.length} créance(s) ou dette(s) en devise restent ouvertes ; les écarts latents au cours de clôture sont listés dans le contrôle interne.`)
    recommendations.push('Suivre les créances et dettes en USD par facture et constater les écarts de conversion à la clôture de l’exercice (comptes 478/479).')
  }
  if (k.receivables > 0 && k.revenue > 0 && k.receivables > k.revenue) {
    risks.push(`Créances clients élevées : ${money(k.receivables)}, supérieures au chiffre d’affaires HT de la période (${money(k.revenue)}).`)
    recommendations.push('Mettre en place des relances clients et rapprocher chaque encaissement de sa facture (lettrage du compte 411).')
  }
  const loan = books.ledger.find(a => a.account.startsWith('16'))
  if (loan && loan.closing < 0) risks.push(`Endettement bancaire restant : ${money(-loan.closing)} ; charge d’intérêts à couvrir chaque mois.`)
  if (k.taxAndSocialDebts > 0) {
    risks.push(`Dettes fiscales et sociales : ${money(k.taxAndSocialDebts)} à régler aux échéances légales (risque de pénalités).`)
    recommendations.push('Ventiler les dettes sociales et fiscales par organisme (CNSS, INPP, ONEM, DGI) et planifier leur paiement.')
  }
  const shortDebts = k.payables + k.taxAndSocialDebts
  if (shortDebts > 0) {
    const ratio = Math.round((k.cash / shortDebts) * 100)
    ;(ratio < 100 ? risks : recommendations).push(`Trésorerie disponible (${money(k.cash)}) = ${ratio} % des dettes fournisseurs, fiscales et sociales (${money(shortDebts)}).`)
  }
  const missingPieces = engine.anomalies.filter(a => /pi[èe]ce justificative/i.test(a.message)).map(a => a.opRef).filter(Boolean)
  if (missingPieces.length) recommendations.push(`Obtenir les pièces justificatives manquantes (opérations ${[...new Set(missingPieces)].join(', ')}).`)
  if (engine.payroll) recommendations.push('Faire vérifier les retenues et cotisations de paie (taux légaux non recalculés par le module).')
  recommendations.push('Faire valider chaque écriture par l’expert-comptable : les livres restent provisoires jusque-là.')

  const accountLabel = (n: string) => chart.label(n)
  return {
    header: {
      title: dossier.company ? `Dossier comptable — ${dossier.company}` : 'Traitement comptable',
      company: dossier.company, period, currency: cur, periodStart: engine.periodStart, periodEnd: engine.periodEnd,
      dossierId: meta.dossierId, batchId: meta.batchId, classification: meta.classification, model: meta.model, modelNotice: meta.modelNotice,
      reader: meta.reader ?? null,
      counts: { operations: classified.length, entries: engine.entries.length, pending: engine.entries.filter(e => e.status === 'pending').length },
      rates: dossier.rates.map(r => ({ date: r.date, currency: r.currency, rate: formatRate(r.rateMicro) })),
      sources: [CHART_SOURCE, 'TVA RDC 16 % : Ordonnance-loi n° 10/001 du 20 août 2010 — à vérifier sur le texte officiel et les lois de finances en vigueur.'],
      disclaimer: 'Propositions d’écritures générées et calculées par le code de l’application : rien n’est comptabilisé définitivement sans la validation d’un expert-comptable. Le score de confiance ne vaut pas preuve de conformité fiscale. Document non fiscal.',
    },
    operations,
    journal: engine.entries.map(e => ({
      key: e.key, opRef: e.opRef, date: e.date, journal: e.journal, journalLabel: JOURNALS[e.journal], piece: e.piece, label: e.label, status: e.status, notes: e.notes,
      lines: e.lines.map(l => ({ ...l, accountLabel: accountLabel(l.account), ...(l.rateMicro ? { rate: formatRate(l.rateMicro) } : {}) })),
    })),
    ledger: books.ledger.map(a => ({ account: a.account, label: a.label, opening: a.opening, debit: a.debit, credit: a.credit, closing: a.closing, lines: a.lines })),
    trialBalance: books.trialBalance,
    vat: books.vat,
    stocks: books.stocks,
    assets: books.assets,
    payroll: books.payroll,
    statements: { income: books.income, balanceSheet: books.balanceSheet, cashFlow: books.cashFlow },
    controls: anomalies,
    management: {
      kpis: [
        { label: "Chiffre d'affaires HT", amount: k.revenue },
        { label: 'Charges opérationnelles (hors personnel)', amount: k.charges - (books.income.lines.find(l => l.code === 'RK')?.amount ?? 0) },
        { label: 'Charges de personnel', amount: books.income.lines.find(l => l.code === 'RK')?.amount ?? 0 },
        { label: 'Résultat avant impôt', amount: books.income.result },
        { label: 'Trésorerie disponible', amount: k.cash },
        { label: 'Créances clients', amount: k.receivables },
        { label: 'Dettes fournisseurs (exploitation et investissements)', amount: k.payables },
        { label: 'Dettes fiscales et sociales', amount: k.taxAndSocialDebts },
        { label: 'TVA collectée', amount: k.vatCollected },
        { label: 'TVA déductible', amount: k.vatDeductible },
      ],
      risks, recommendations,
    },
  }
}

/** The short text answer of the chat, above the report. */
export function summaryText(report: Report, extra: string[] = []): string {
  const h = report.header
  const cur = h.currency
  const money = (c: number) => `${formatAmount(c)} ${cur}`
  const result = report.statements.income.result
  const agreed = report.operations.filter(o => o.agreed === true).length
  const lines = [
    `${h.title}${h.period ? ` — ${h.period}` : ''} : ${h.counts.operations} opération(s) lue(s), ${h.counts.entries} écriture(s) proposée(s)${h.counts.pending ? `, dont ${h.counts.pending} en attente` : ''}. Toutes restent en attente de validation par l’expert-comptable.`,
    h.classification === 'model'
      ? `Classement : modèle de décision ${h.model} et règles du module d’accord sur ${agreed}/${report.operations.length} opération(s) ; montants, conversions et totaux calculés par le code.`
      : `Classement par les règles du module (sans modèle d’IA${h.modelNotice ? ` : ${h.modelNotice}` : ''}) ; montants, conversions et totaux calculés par le code.`,
    h.reader?.model
      ? `Lecture : code + modèle de lecture ${h.reader.model}${h.reader.split ? ' (découpage des opérations par le modèle)' : ''} — ${h.reader.filled} complément(s) vérifié(s) dans le texte, ${h.reader.rejected} valeur(s) rejetée(s).`
      : `Lecture par le code${h.reader?.notice ? ` (modèle de lecture non utilisé : ${h.reader.notice})` : ''}.`,
        report.trialBalance.balanced ? `Balance équilibrée : ${money(report.trialBalance.totals.closingDebit)} au débit et au crédit.` : 'Attention : balance déséquilibrée.',
    report.journal.length > 0 && h.periodEnd ? `Résultat avant impôt : ${money(result)}. Trésorerie : ${money(report.statements.cashFlow.closing)}.` : '',
    ...extra,
    `${report.controls.filter(c => c.level !== 'info').length} point(s) de contrôle à examiner. Le détail (journal, grand livre, balance, TVA, stocks, immobilisations, paie, états financiers, contrôle interne, rapport) est ci-dessous.`,
  ]
  return lines.filter(Boolean).join('\n')
}
