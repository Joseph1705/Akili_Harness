/**
 * Ledger engine (compta.md §7–8): journals, general ledger, trial balance, VAT table, stocks, fixed assets,
 * payroll, SYSCOHADA income statement and balance sheet, cash-flow statement, controls and dashboard figures.
 * Pure functions of the entries: every figure is an aggregation by code, never written by a model.
 */
import { normalSide, type Chart } from './chart.js'
import { convert, formatAmount, formatRate, type Cents } from './money.js'
import type { AssetRow, EngineResult, OpenItem, PayrollSummary, StockRow } from './engine.js'
import { JOURNALS, type Anomaly, type Entry, type Journal } from './types.js'

export interface LedgerLine { date: string | null; journal: Journal; piece: string | null; label: string; debit: Cents; credit: Cents; balance: Cents; entryKey: string; opRef: string }
export interface LedgerAccount { account: string; label: string; opening: Cents; lines: LedgerLine[]; debit: Cents; credit: Cents; closing: Cents }
export interface TrialRow { account: string; label: string; openingDebit: Cents; openingCredit: Cents; debit: Cents; credit: Cents; closingDebit: Cents; closingCredit: Cents }
export interface VatRow { date: string | null; piece: string | null; label: string; account: string; base: Cents; vat: Cents; opRef: string }
export interface StatementLine { code: string; label: string; amount: Cents; total?: boolean }
export interface SheetLine { code: string; label: string; gross: Cents; depreciation: Cents; net: Cents }

export interface Books {
  currency: string
  journals: Array<{ journal: Journal; label: string; entries: Entry[]; debit: Cents; credit: Cents }>
  ledger: LedgerAccount[]
  trialBalance: { rows: TrialRow[]; totals: Omit<TrialRow, 'account' | 'label'>; balanced: boolean }
  vat: { collected: VatRow[]; deductiblePurchases: VatRow[]; deductibleAssets: VatRow[]; totals: { collected: Cents; deductiblePurchases: Cents; deductibleAssets: Cents; net: Cents } }
  stocks: Array<StockRow & { consumption: Cents; variation: Cents }>
  assets: Array<AssetRow & { cumulative: Cents; netBookValue: Cents }>
  payroll: PayrollSummary | null
  income: { lines: StatementLine[]; result: Cents }
  balanceSheet: { assets: SheetLine[]; liabilities: StatementLine[]; totalAssets: Cents; totalLiabilities: Cents }
  cashFlow: { opening: Cents; operating: Cents; investing: Cents; financing: Cents; closing: Cents; lines: StatementLine[] }
  controls: Anomaly[]
  kpis: { revenue: Cents; charges: Cents; result: Cents; cash: Cents; receivables: Cents; payables: Cents; vatCollected: Cents; vatDeductible: Cents; taxAndSocialDebts: Cents }
}

/** Entries that count in the books: proposals and validated ones (a reversed entry stays, with its contrepassation). */
export function countedEntries(entries: Entry[], validatedOnly = false): Entry[] {
  return entries.filter(e => (validatedOnly ? ['validated', 'reversed'] : ['proposed', 'validated', 'reversed']).includes(e.status))
}

const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((s, x) => s + f(x), 0)

export function buildBooks(engine: EngineResult, chart: Chart, opts: { validatedOnly?: boolean } = {}): Books {
  const entries = countedEntries(engine.entries, opts.validatedOnly)
    .slice().sort((a, b) => (a.journal === 'AN' ? -1 : 0) - (b.journal === 'AN' ? -1 : 0) || (a.date ?? '').localeCompare(b.date ?? ''))
  const controls: Anomaly[] = []

  // Journals.
  const journals = (Object.keys(JOURNALS) as Journal[]).map(j => {
    const list = entries.filter(e => e.journal === j)
    return { journal: j, label: JOURNALS[j], entries: list, debit: sum(list, e => sum(e.lines, l => l.debit)), credit: sum(list, e => sum(e.lines, l => l.credit)) }
  }).filter(j => j.entries.length)

  // General ledger: the AN journal is the opening balance, the rest are the period's movements.
  const accounts = new Map<string, LedgerAccount>()
  const acc = (n: string) => {
    let a = accounts.get(n)
    if (!a) { a = { account: n, label: chart.label(n), opening: 0, lines: [], debit: 0, credit: 0, closing: 0 }; accounts.set(n, a) }
    return a
  }
  for (const e of entries) {
    for (const l of e.lines) {
      const a = acc(l.account)
      if (e.journal === 'AN') { a.opening += l.debit - l.credit; continue }
      a.debit += l.debit
      a.credit += l.credit
      a.lines.push({ date: e.date, journal: e.journal, piece: e.piece, label: l.label || e.label, debit: l.debit, credit: l.credit, balance: 0, entryKey: e.key, opRef: e.opRef })
    }
  }
  const ledger = [...accounts.values()].sort((a, b) => a.account.localeCompare(b.account))
  for (const a of ledger) {
    let running = a.opening
    for (const l of a.lines) { running += l.debit - l.credit; l.balance = running }
    a.closing = a.opening + a.debit - a.credit
  }
  const bal = (prefixes: string[], exclude: string[] = []) => sum(ledger.filter(a => prefixes.some(p => a.account.startsWith(p)) && !exclude.some(p => a.account.startsWith(p))), a => a.closing)
  const debitBal = (prefixes: string[], exclude: string[] = []) => sum(ledger.filter(a => prefixes.some(p => a.account.startsWith(p)) && !exclude.some(p => a.account.startsWith(p)) && a.closing > 0), a => a.closing)
  const creditBal = (prefixes: string[], exclude: string[] = []) => -sum(ledger.filter(a => prefixes.some(p => a.account.startsWith(p)) && !exclude.some(p => a.account.startsWith(p)) && a.closing < 0), a => a.closing)

  // Trial balance.
  const rows: TrialRow[] = ledger.map(a => ({
    account: a.account, label: a.label,
    openingDebit: Math.max(a.opening, 0), openingCredit: Math.max(-a.opening, 0), debit: a.debit, credit: a.credit,
    closingDebit: Math.max(a.closing, 0), closingCredit: Math.max(-a.closing, 0),
  }))
  const totals = {
    openingDebit: sum(rows, r => r.openingDebit), openingCredit: sum(rows, r => r.openingCredit), debit: sum(rows, r => r.debit), credit: sum(rows, r => r.credit),
    closingDebit: sum(rows, r => r.closingDebit), closingCredit: sum(rows, r => r.closingCredit),
  }
  const balanced = totals.openingDebit === totals.openingCredit && totals.debit === totals.credit && totals.closingDebit === totals.closingCredit
  controls.push(balanced
    ? { level: 'info', opRef: null, message: `Équilibre général vérifié : ${formatAmount(totals.closingDebit)} au débit = ${formatAmount(totals.closingCredit)} au crédit.` }
    : { level: 'error', opRef: null, message: 'Balance déséquilibrée : à corriger avant toute validation.' })

  // VAT table (the month's settlement entry is not a VAT operation).
  const vatRows = (prefix: string[], side: 'credit' | 'debit') => entries.filter(e => e.opRef !== 'TVA' && e.journal !== 'AN').flatMap(e => e.lines
    .filter(l => prefix.some(p => l.account.startsWith(p)) && (side === 'credit' ? l.credit : l.debit) > 0)
    .map(l => ({
      date: e.date, piece: e.piece, label: e.label, account: l.account, opRef: e.opRef,
      vat: side === 'credit' ? l.credit - l.debit : l.debit - l.credit,
      base: sum(e.lines.filter(x => /^[2367]/.test(x.account)), x => side === 'credit' ? x.credit - x.debit : x.debit - x.credit),
    })))
  const collected = vatRows(['443'], 'credit')
  const deductiblePurchases = vatRows(['4452', '4453', '4454'], 'debit')
  const deductibleAssets = vatRows(['4451'], 'debit')
  const vatTotals = { collected: sum(collected, r => r.vat), deductiblePurchases: sum(deductiblePurchases, r => r.vat), deductibleAssets: sum(deductibleAssets, r => r.vat), net: 0 }
  vatTotals.net = vatTotals.collected - vatTotals.deductiblePurchases - vatTotals.deductibleAssets

  // Stocks, fixed assets.
  const stocks = engine.stocks.map(s => ({ ...s, consumption: s.opening + s.purchases - (s.closing ?? 0), variation: s.opening - (s.closing ?? s.opening) }))
  const assets = engine.assets.map(a => ({ ...a, cumulative: a.priorDepreciation + a.dotation, netBookValue: a.gross - a.priorDepreciation - a.dotation }))

  // Income statement (SYSCOHADA révisé, compte de résultat). Charges: debit − credit; products: credit − debit.
  const charge = (p: string[], ex: string[] = []) => bal(p, ex)
  const product = (p: string[], ex: string[] = []) => -bal(p, ex)
  const L = (code: string, label: string, amount: Cents, total = false): StatementLine => ({ code, label, amount, ...(total ? { total } : {}) })
  const TA = product(['701']), RA = charge(['601']), RB = charge(['6031'])
  const TB = product(['702', '703', '704']), TC = product(['705', '706']), TD = product(['707'])
  const TE = product(['73']), TF = product(['72']), TG = product(['71']), TH = product(['75']), TI = product(['781'])
  const RC = charge(['602']), RD = charge(['6032']), RE = charge(['604', '605', '608']), RF = charge(['6033'])
  const RG = charge(['61']), RH = charge(['62', '63']), RI = charge(['64']), RJ = charge(['65']), RK = charge(['66'])
  const TJ = product(['791', '798', '799']), RL = charge(['681', '691'])
  const TK = product(['77']), TL = product(['797']), TM = product(['787']), RM = charge(['67']), RN = charge(['697'])
  const TN = product(['82']), TO = product(['84', '86', '88']), RO = charge(['81']), RP = charge(['83', '85'])
  const RQ = charge(['87']), RS = charge(['89'])
  const XA = TA - RA - RB
  const XB = TA + TB + TC + TD
  const XC = XB + TE + TF + TG + TH + TI - RA - RB - RC - RD - RE - RF - RG - RH - RI - RJ
  const XD = XC - RK
  const XE = XD + TJ - RL
  const XF = TK + TL + TM - RM - RN
  const XG = XE + XF
  const XH = TN + TO - RO - RP
  const XI = XG + XH - RQ - RS
  const income = {
    result: XI,
    lines: [
      L('TA', 'Ventes de marchandises', TA), L('RA', 'Achats de marchandises', RA), L('RB', 'Variation de stocks de marchandises', RB), L('XA', 'Marge commerciale', XA, true),
      L('TB', 'Ventes de produits fabriqués', TB), L('TC', 'Travaux, services vendus', TC), L('TD', 'Produits accessoires', TD), L('XB', "Chiffre d'affaires", XB, true),
      L('TE', 'Production stockée (ou déstockage)', TE), L('TF', 'Production immobilisée', TF), L('TG', "Subventions d'exploitation", TG), L('TH', 'Autres produits', TH), L('TI', "Transferts de charges d'exploitation", TI),
      L('RC', 'Achats de matières premières et fournitures liées', RC), L('RD', 'Variation de stocks de matières premières', RD), L('RE', 'Autres achats', RE), L('RF', "Variation de stocks d'autres approvisionnements", RF),
      L('RG', 'Transports', RG), L('RH', 'Services extérieurs', RH), L('RI', 'Impôts et taxes', RI), L('RJ', 'Autres charges', RJ), L('XC', 'Valeur ajoutée', XC, true),
      L('RK', 'Charges de personnel', RK), L('XD', "Excédent brut d'exploitation", XD, true),
      L('TJ', "Reprises d'amortissements, provisions et dépréciations", TJ), L('RL', 'Dotations aux amortissements, provisions et dépréciations', RL), L('XE', "Résultat d'exploitation", XE, true),
      L('TK', 'Revenus financiers et assimilés', TK), L('TL', 'Reprises de provisions financières', TL), L('TM', 'Transferts de charges financières', TM), L('RM', 'Frais financiers et charges assimilées', RM), L('RN', 'Dotations financières', RN), L('XF', 'Résultat financier', XF, true),
      L('XG', 'Résultat des activités ordinaires', XG, true),
      L('TN', "Produits des cessions d'immobilisations", TN), L('TO', 'Autres produits HAO', TO), L('RO', "Valeurs comptables des cessions d'immobilisations", RO), L('RP', 'Autres charges HAO', RP), L('XH', 'Résultat hors activités ordinaires', XH, true),
      L('RQ', 'Participation des travailleurs', RQ), L('RS', 'Impôts sur le résultat', RS), L('XI', 'Résultat net (avant impôt si non calculé)', XI, true),
    ],
  }

  // Balance sheet. Class 4 accounts go to assets or liabilities by the side of their closing balance.
  const sheet = (code: string, label: string, gross: string[], dep: string[], grossEx: string[] = [], depEx: string[] = []): SheetLine => {
    const g = bal(gross, grossEx), d = -bal(dep, depEx)
    return { code, label, gross: g, depreciation: d, net: g - d }
  }
  const assetLines: SheetLine[] = [
    sheet('AD', 'Immobilisations incorporelles', ['21'], ['281', '291']),
    sheet('AJ', 'Terrains', ['22'], ['282', '292']),
    sheet('AK', 'Bâtiments, installations techniques et agencements', ['23'], ['283', '293']),
    sheet('AL', 'Matériel, mobilier et actifs biologiques', ['24'], ['284', '294'], ['245'], ['2845']),
    sheet('AN', 'Matériel de transport', ['245'], ['2845']),
    sheet('AQ', 'Immobilisations financières', ['25', '26', '27'], ['296', '297']),
    sheet('BB', 'Stocks et encours', ['3'], ['39'], ['39']),
    { code: 'BH', label: 'Fournisseurs, avances versées', gross: debitBal(['409']), depreciation: 0, net: debitBal(['409']) },
    { code: 'BI', label: 'Clients', gross: debitBal(['41'], ['419']), depreciation: 0, net: debitBal(['41'], ['419']) },
    { code: 'BJ', label: 'Autres créances', gross: debitBal(['40', '42', '43', '44', '45', '46', '47', '48'], ['409']), depreciation: 0, net: debitBal(['40', '42', '43', '44', '45', '46', '47', '48'], ['409']) },
    { code: 'BS', label: 'Trésorerie – Actif', gross: debitBal(['5']), depreciation: 0, net: debitBal(['5']) },
  ].filter(l => l.gross || l.depreciation)
  const liabilityLines: StatementLine[] = [
    L('CA', 'Capital', -bal(['10'])), L('CF', 'Réserves', -bal(['11'])), L('CH', 'Report à nouveau', -bal(['12'])), L('CJ', 'Résultat net de la période', XI),
    L('CL', "Subventions d'investissement", -bal(['14'])), L('CM', 'Provisions réglementées', -bal(['15'])),
    L('DA', 'Emprunts et dettes financières diverses', -bal(['16'])), L('DB', 'Dettes de location-acquisition', -bal(['17'])), L('DC', 'Provisions pour risques et charges', -bal(['19'])),
    L('DH', 'Dettes circulantes HAO (fournisseurs d’investissements)', creditBal(['48'])), L('DI', 'Clients, avances reçues', creditBal(['41'])),
    L('DJ', "Fournisseurs d'exploitation", creditBal(['40'])), L('DK', 'Dettes fiscales et sociales', creditBal(['42', '43', '44'])), L('DM', 'Autres dettes', creditBal(['45', '46', '47'])),
    L('DT', 'Trésorerie – Passif', creditBal(['5'])),
  ].filter(l => l.amount)
  const totalAssets = sum(assetLines, l => l.net)
  const totalLiabilities = sum(liabilityLines, l => l.amount)
  if (totalAssets !== totalLiabilities) controls.push({ level: 'error', opRef: null, message: `Bilan déséquilibré : actif ${formatAmount(totalAssets)} ≠ passif ${formatAmount(totalLiabilities)}.` })

  // Cash flow (direct method): every bank or cash movement classified by its counterpart accounts.
  const isCash = (a: string) => /^5[0-8]/.test(a) && !a.startsWith('585')
  let operating = 0, investing = 0, financing = 0
  for (const e of entries) {
    if (e.journal === 'AN' || !e.lines.some(l => isCash(l.account))) continue
    for (const l of e.lines) {
      if (isCash(l.account)) continue
      const flow = l.credit - l.debit
      if (/^(2|481|485|82)/.test(l.account)) investing += flow
      else if (/^(10|11|14|16|17|18)/.test(l.account)) financing += flow
      else operating += flow
    }
  }
  const openingCash = sum(ledger.filter(a => isCash(a.account)), a => a.opening)
  const closingCash = sum(ledger.filter(a => isCash(a.account)), a => a.closing)
  const cashFlow = {
    opening: openingCash, operating, investing, financing, closing: closingCash,
    lines: [
      L('ZA', 'Trésorerie nette au début de la période', openingCash), L('ZB', 'Flux de trésorerie des activités opérationnelles', operating),
      L('ZC', "Flux de trésorerie des activités d'investissement", investing), L('ZF', 'Flux de trésorerie des activités de financement', financing),
      L('ZG', 'Variation de la trésorerie nette de la période', operating + investing + financing, true), L('ZH', 'Trésorerie nette à la fin de la période', closingCash, true),
    ],
  }
  if (openingCash + operating + investing + financing !== closingCash) controls.push({ level: 'error', opRef: null, message: 'Tableau des flux de trésorerie : la variation ne correspond pas aux soldes de trésorerie.' })

  // Controls.
  for (const a of ledger) {
    const side = normalSide(a.account)
    if (side === 'debit' && a.closing < 0) controls.push({ level: 'warning', opRef: null, message: `Solde anormal : ${a.account} ${a.label} est créditeur (${formatAmount(-a.closing)}).` })
    if (side === 'credit' && a.closing > 0) controls.push({ level: 'warning', opRef: null, message: `Solde anormal : ${a.account} ${a.label} est débiteur (${formatAmount(a.closing)}).` })
  }
  const waiting = ledger.find(a => a.account.startsWith('471') && a.closing !== 0)
  if (waiting) controls.push({ level: 'warning', opRef: null, message: `Compte d'attente 471 non soldé : ${formatAmount(waiting.closing)}. À reclasser avant clôture.` })
  const idle = ledger.filter(a => a.lines.length === 0 && a.opening !== 0).map(a => a.account)
  if (idle.length) controls.push({ level: 'info', opRef: null, message: `Comptes sans mouvement sur la période : ${idle.join(', ')}.` })
  const pending = engine.entries.filter(e => e.status === 'pending')
  if (pending.length) controls.push({ level: 'warning', opRef: null, message: `${pending.length} écriture(s) en attente, exclue(s) des livres provisoires.` })
  const proposed = engine.entries.filter(e => e.status === 'proposed').length
  if (proposed) controls.push({ level: 'info', opRef: null, message: `${proposed} écriture(s) proposée(s), non validée(s) : livres provisoires jusqu’à la validation de l’expert-comptable.` })
  controls.push(...latentExchange(engine.openItems, engine))

  return {
    currency: engine.currency, journals, ledger, trialBalance: { rows, totals, balanced },
    vat: { collected, deductiblePurchases, deductibleAssets, totals: vatTotals },
    stocks, assets, payroll: engine.payroll, income, balanceSheet: { assets: assetLines, liabilities: liabilityLines, totalAssets, totalLiabilities }, cashFlow, controls,
    kpis: {
      revenue: XB, charges: charge(['6']), result: XI, cash: closingCash, receivables: debitBal(['41'], ['419']),
      payables: creditBal(['40', '481']), vatCollected: vatTotals.collected, vatDeductible: vatTotals.deductiblePurchases + vatTotals.deductibleAssets,
      taxAndSocialDebts: creditBal(['42', '43', '44']),
    },
  }
}

/** Open foreign-currency receivables and payables revalued at the period's closing rate: information, not entries. */
function latentExchange(items: OpenItem[], engine: EngineResult): Anomaly[] {
  const out: Anomaly[] = []
  if (!engine.periodEnd) return out
  for (const item of items) {
    if (item.foreignOpen <= 0) continue
    const closing = engine.rates.filter(r => r.currency === item.currency && r.date <= engine.periodEnd!).sort((a, b) => b.date.localeCompare(a.date))[0]
    if (!closing) continue
    const diff = convert(item.foreignOpen, closing.rateMicro) - convert(item.foreignOpen, item.bookRateMicro)
    if (diff === 0) continue
    const gain = item.side === 'client' ? diff > 0 : diff < 0
    out.push({
      level: 'info', opRef: null,
      message: `Écart de change latent sur ${item.piece} (${item.side === 'client' ? 'créance' : 'dette'} ouverte de ${formatAmount(item.foreignOpen)} ${item.currency}, cours ${formatRate(item.bookRateMicro)} → ${formatRate(closing.rateMicro)} au ${closing.date}) : ${gain ? 'gain' : 'perte'} de ${formatAmount(Math.abs(diff))} ${engine.currency}. Non comptabilisé : à constater à la clôture (comptes 478/479${gain ? '' : ' et provision'}).`,
    })
  }
  return out
}
