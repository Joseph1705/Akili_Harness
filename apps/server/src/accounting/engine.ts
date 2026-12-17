/**
 * Double-entry engine (compta.md §5, rule 6). Each classified operation goes through the template of its kind and
 * becomes one or more balanced entries; every amount is computed here, in integer centimes. Entries are proposals:
 * nothing is final until a person validates it (store.ts). What cannot be posted safely stays pending, with the
 * reason listed in the anomalies — never guessed.
 */
import { accountClass, normalSide, type Chart } from './chart.js'
import { applyPercent, convert, divide, formatAmount, formatRate, splitByPercents, type Cents } from './money.js'
import type { Anomaly, Classified, Entry, EntryLine, Journal, Means, Nature, ParsedDossier, ParsedOperation } from './types.js'

/** Accounts the templates post to. Defaults of the module; a firm may change them later (HANDOFF_ACCOUNTING.md). */
export const ACCOUNTS = {
  banque: '521', caisse: '571', clients: '411', fournisseurs: '401', fournisseursImmo: '481', avancesFournisseurs: '409',
  tvaFactureeVentes: '4431', tvaFactureeServices: '4432', tvaRecImmo: '4451', tvaRecAchats: '4452', tvaRecTransport: '4453', tvaRecServices: '4454',
  tvaDue: '4441', creditTva: '4449', emprunts: '162', interets: '671', fraisBancaires: '631',
  gainChange: '756', perteChange: '656', salaires: '661', chargesSociales: '664', personnel: '422', organismesSociaux: '431', impotsRetenus: '447',
  ventesServices: '706', ventesMarchandises: '701', attente: '471', dotations: '681', capital: '101', virementsFonds: '585',
}

const PURCHASE_ACCOUNT: Partial<Record<Nature, string>> = {
  stock_carburant: '6042', stock_pieces: '6044', stock_marchandises: '601', stock_fournitures: '6041', fournitures_non_stockees: '6055',
  service_entretien: '624', service_sous_traitance: '621', service_transport: '618', service_honoraires: '632', service_loyer: '622',
  service_telecom: '628', service_assurance: '625',
}
const STOCK_ACCOUNT: Partial<Record<Nature, { stock: string; variation: string }>> = {
  stock_carburant: { stock: '331', variation: '6033' }, stock_pieces: { stock: '332', variation: '6033' },
  stock_fournitures: { stock: '333', variation: '6033' }, stock_marchandises: { stock: '311', variation: '6031' },
}
const ASSET_ACCOUNT: Partial<Record<Nature, { asset: string; depreciation: string }>> = {
  immobilisation_transport: { asset: '2451', depreciation: '2845' }, immobilisation_machines: { asset: '241', depreciation: '2841' },
  immobilisation_informatique: { asset: '2442', depreciation: '2844' }, immobilisation_mobilier: { asset: '2444', depreciation: '2844' },
}

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

function stockNatureOf(label: string): Nature {
  const t = fold(label)
  if (/carburant|diesel|gasoil|combustible|lubrifiant/.test(t)) return 'stock_carburant'
  if (/pieces?|rechange/.test(t)) return 'stock_pieces'
  if (/marchandises?/.test(t)) return 'stock_marchandises'
  return 'stock_fournitures'
}

function assetAccountsOf(label: string): { asset: string; depreciation: string } {
  const t = fold(label)
  if (/vehicule|camion|transport|voiture/.test(t)) return { asset: '2451', depreciation: '2845' }
  if (/informatique|bureau|mobilier/.test(t)) return { asset: '244', depreciation: '2844' }
  if (/machine|equipement|outillage|materiel industriel/.test(t)) return { asset: '241', depreciation: '2841' }
  return { asset: '24', depreciation: '284' }
}

export interface AssetRow {
  label: string; account: string; depreciationAccount: string; gross: Cents; priorDepreciation: Cents; lifeYears: number | null
  serviceDate: string | null; source: string; piece: string | null; dotation: Cents
}
export interface StockRow { nature: Nature; label: string; account: string; opening: Cents; purchases: Cents; closing: Cents | null }
export interface OpenItem { side: 'client' | 'fournisseur'; piece: string; counterparty: string | null; currency: string; foreignOpen: Cents; bookRateMicro: number; account: string }
export interface Confidence { score: number; band: string; criteria: Array<{ label: string; points: number; max: number }> }
export interface PayrollSummary { currency: string; rateMicro: number | null; gross: Cents; incomeTax: Cents; employeeSocial: Cents; net: Cents; employerSocial: Cents; netPaid: Cents }

export interface EngineInput { dossier: ParsedDossier; classified: Classified[]; chart: Chart }
export interface EngineResult {
  currency: string
  periodStart: string | null
  periodEnd: string | null
  entries: Entry[]
  anomalies: Anomaly[]
  confidence: Record<string, Confidence>
  assets: AssetRow[]
  stocks: StockRow[]
  payroll: PayrollSummary | null
  openItems: OpenItem[]
  rates: ParsedDossier['rates']
}

export function band(score: number): string {
  if (score >= 90) return 'Proposition de validation'
  if (score >= 70) return 'Vérification ciblée'
  if (score >= 40) return 'Intervention humaine'
  return 'Mise en attente'
}

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
const pad = (n: number) => String(n).padStart(2, '0')

function cleanTitle(title: string): string {
  const t = title.replace(/^[^:]*\d[^:]*:\s*/, '').trim() || title.trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export function buildEntries(input: EngineInput): EngineResult {
  const { dossier, chart } = input
  const local = dossier.currency
  const entries: Entry[] = []
  const anomalies: Anomaly[] = []
  const confidence: Record<string, Confidence> = {}
  const assets: AssetRow[] = []
  const stocks = new Map<Nature, StockRow>()
  const openItems: OpenItem[] = []
  let payroll: PayrollSummary | null = null
  const note = (level: Anomaly['level'], opRef: string | null, message: string) => anomalies.push({ level, opRef, message })

  const datedOps = input.classified.map(c => c.op.date).filter((d): d is string => Boolean(d)).sort()
  const period = dossier.period ?? (datedOps[0] ? { year: Number(datedOps[0].slice(0, 4)), month: Number(datedOps[0].slice(5, 7)) } : null)
  const periodStart = period ? `${period.year}-${pad(period.month)}-01` : null
  const periodEnd = period ? `${period.year}-${pad(period.month)}-${pad(lastDay(period.year, period.month))}` : null

  let seq = 0
  const push = (opRef: string, e: Omit<Entry, 'key' | 'opRef' | 'status' | 'notes'> & { status?: Entry['status']; notes?: string[] }) => {
    const lines = e.lines.filter(l => l.debit !== 0 || l.credit !== 0)
    const debit = lines.reduce((s, l) => s + l.debit, 0)
    const credit = lines.reduce((s, l) => s + l.credit, 0)
    // The engine never emits an unbalanced or unknown-account entry: a bug here must fail loudly, not post.
    if (debit !== credit) throw new Error(`Écriture déséquilibrée (${opRef}) : ${debit} ≠ ${credit}`)
    for (const l of lines) if (!chart.resolvable(l.account)) throw new Error(`Compte inconnu ${l.account} (${opRef})`)
    const entry: Entry = { key: `${opRef}-${++seq}`, opRef, status: e.status ?? 'proposed', notes: e.notes ?? [], date: e.date, journal: e.journal, piece: e.piece, label: e.label, lines }
    entries.push(entry)
    return entry
  }
  const D = (account: string, amount: Cents, label: string, fx?: Partial<EntryLine>): EntryLine => ({ account, label, debit: amount, credit: 0, ...fx })
  const Cr = (account: string, amount: Cents, label: string, fx?: Partial<EntryLine>): EntryLine => ({ account, label, debit: 0, credit: amount, ...fx })
  const treasury = (m: Means) => (m === 'caisse' ? ACCOUNTS.caisse : ACCOUNTS.banque)
  const treasuryJournal = (m: Means): Journal => (m === 'caisse' ? 'CA' : 'BQ')

  for (const w of dossier.warnings) note('warning', null, w)
  for (const n of dossier.notes ?? []) note('info', n.opRef, n.message)
  // ── Opening balance ─────────────────────────────────────────────────────────────────────────────────────────
  for (const s of dossier.stocks) {
    const nature = stockNatureOf(s.label)
    stocks.set(nature, { nature, label: s.label, account: STOCK_ACCOUNT[nature]!.stock, opening: s.cents, purchases: 0, closing: null })
  }
  for (const a of dossier.assets) {
    const acc = assetAccountsOf(a.label)
    assets.push({ label: a.label, account: acc.asset, depreciationAccount: acc.depreciation, gross: a.gross, priorDepreciation: a.depreciation, lifeYears: a.lifeYears, serviceDate: null, source: 'ouverture', piece: null, dotation: 0 })
  }
  if (dossier.opening.length) {
    const lines: EntryLine[] = []
    for (const o of dossier.opening) {
      const amount = (o.debit ?? 0) + (o.credit ?? 0)
      let account = chart.matchLabel(o.label)
      if (!account) {
        note('error', 'AN', `Ouverture : « ${o.label} » ne correspond à aucun compte connu — porté au compte d'attente ${ACCOUNTS.attente}.`)
        account = ACCOUNTS.attente
      }
      const credit = o.sideUnknown ? normalSide(account) === 'credit' : o.credit !== null
      const put = (acc: string, cents: Cents, label: string) => lines.push(credit ? Cr(acc, cents, label) : D(acc, cents, label))
      const split = (parts: Array<{ account: string; cents: Cents; label: string }>, what: string) => {
        const sum = parts.reduce((s, p) => s + p.cents, 0)
        if (parts.length && sum === amount) parts.forEach(p => put(p.account, p.cents, p.label))
        else {
          if (parts.length) note('warning', 'AN', `Ouverture : le détail des ${what} (${formatAmount(sum)}) ne correspond pas au solde « ${o.label} » (${formatAmount(amount)}) ; solde porté globalement.`)
          put(account!, amount, o.label)
        }
      }
      if (account === '24' && !assets.length) note('warning', 'AN', `Ouverture : « ${o.label} » sans détail par immobilisation : comptes et amortissements de ces biens à préciser.`)
      if (account === '24') split(assets.map(a => ({ account: a.account, cents: a.gross, label: a.label })), 'immobilisations')
      else if (account === '284') split(assets.map(a => ({ account: a.depreciationAccount, cents: a.priorDepreciation, label: `Amortissements ${a.label}` })), 'amortissements')
      else if ((account === '33' || account === '31') && !dossier.stocks.length) {
        // "Stock de marchandises : 30 000 000" with no detail: one stock, followed through purchases and inventory.
        const nature = stockNatureOf(o.label)
        const s = { nature, label: o.label.replace(/^stocks?\s+(de\s+|d['’])?/i, '').replace(/^./, c => c.toUpperCase()), account: STOCK_ACCOUNT[nature]!.stock, opening: amount, purchases: 0, closing: null }
        stocks.set(nature, s)
        put(s.account, amount, o.label)
      } else if (account === '33' || account === '31') split([...stocks.values()].map(s => ({ account: s.account, cents: s.opening, label: `Stock ${s.label}` })), 'stocks')
      else put(account, amount, o.label)
      if (o.sideUnknown) note('info', 'AN', `Ouverture : le sens de « ${o.label} » n'était pas indiqué ; sens usuel du compte ${account} retenu.`)
      if (/dettes? sociales|dettes? fiscales/i.test(o.label)) note('info', 'AN', `Ouverture : « ${o.label} » est un solde global, porté au compte ${account} ; sa ventilation par organisme ou par impôt est à fournir.`)
    }
    const debit = lines.reduce((s, l) => s + l.debit, 0)
    const credit = lines.reduce((s, l) => s + l.credit, 0)
    if (dossier.openingTotal && (dossier.openingTotal.debit !== debit || dossier.openingTotal.credit !== credit)) {
      note('error', 'AN', `Ouverture : les totaux lus (${formatAmount(debit)} / ${formatAmount(credit)}) diffèrent du total annoncé (${formatAmount(dossier.openingTotal.debit)} / ${formatAmount(dossier.openingTotal.credit)}).`)
    }
    if (debit !== credit) {
      note('error', 'AN', `Balance d'ouverture déséquilibrée (${formatAmount(debit)} au débit, ${formatAmount(credit)} au crédit) : écart porté au compte d'attente.`)
      lines.push(debit > credit ? Cr(ACCOUNTS.attente, debit - credit, 'Écart d’ouverture') : D(ACCOUNTS.attente, credit - debit, 'Écart d’ouverture'))
    }
    push('AN', { date: periodStart, journal: 'AN', piece: 'Balance d’ouverture', label: 'Reprise des soldes d’ouverture', lines, status: periodStart ? 'proposed' : 'pending' })
  }

  // ── Exchange rates ──────────────────────────────────────────────────────────────────────────────────────────
  const rateFor = (currency: string, date: string | null, explicit?: number): { rate: number; source: string } | null => {
    if (currency === local) return { rate: 1_000_000, source: 'devise de tenue' }
    if (explicit) return { rate: explicit, source: 'taux indiqué dans l’opération' }
    const r = date ? dossier.rates.find(x => x.currency === currency && x.date === date) : undefined
    return r ? { rate: r.rateMicro, source: `taux du ${date}` } : null
  }
  const fx = (currency: string, foreign: Cents, rate: number): Partial<EntryLine> => (currency === local ? {} : { currency, foreign, rateMicro: rate })

  // ── Operations ──────────────────────────────────────────────────────────────────────────────────────────────
  const seenPieces = new Map<string, string>()
  for (const c of input.classified) {
    const op = c.op
    const ref = op.ref
    const before = entries.length
    const reasonsPending: string[] = []
    let coherent = true
    const label = cleanTitle(op.title)
    const who = op.counterparty ? ` — ${op.counterparty}` : ''

    if (!op.date) reasonsPending.push('date absente')
    const dupKey = op.piece ? `${op.piece}|${op.counterparty ?? ''}` : null
    if (dupKey && seenPieces.has(dupKey)) {
      note('warning', ref, `Facture potentiellement dupliquée : la pièce ${op.piece} figure déjà à l'opération ${seenPieces.get(dupKey)}. Écritures mises en attente.`)
      reasonsPending.push('doublon possible')
    } else if (dupKey) seenPieces.set(dupKey, ref)

    const invoice = (kind: 'achat' | 'vente') => {
      const base = op.amounts.ht ?? op.amounts.ttc
      if (!base) { note('error', ref, 'Montant absent : aucune écriture possible.'); return }
      const currency = base.currency
      const rate = rateFor(currency, op.date, op.rates.explicit)
      if (!rate) { note('error', ref, `Taux de change ${currency}/${local} du ${op.date ?? '(date absente)'} manquant : écriture en attente, rien n'est comptabilisé.`); return }
      const vatBp = op.vatExempt ? 0 : op.vatBp
      if (!op.vatExempt && vatBp === null && !op.amounts.tva) note('info', ref, 'TVA non mentionnée : aucune TVA comptabilisée. À vérifier sur la facture (la TVA de 16 % n’est jamais appliquée par défaut).')
      let htF: Cents
      let vatF: Cents
      if (op.amounts.ht) {
        htF = op.amounts.ht.cents
        vatF = vatBp ? applyPercent(htF, vatBp) : (op.amounts.tva?.cents ?? 0)
        if (op.amounts.tva && vatBp && Math.abs(op.amounts.tva.cents - vatF) > 1) { coherent = false; note('warning', ref, `TVA lue (${formatAmount(op.amounts.tva.cents)}) différente de la TVA calculée (${formatAmount(vatF)}) : montant calculé retenu, à vérifier.`) }
        if (op.amounts.ttc && Math.abs(op.amounts.ttc.cents - htF - vatF) > 1) { coherent = false; note('warning', ref, `Incohérence HT/TVA/TTC : ${formatAmount(htF)} + ${formatAmount(vatF)} ≠ ${formatAmount(op.amounts.ttc.cents)}.`) }
      } else {
        const ttcF = op.amounts.ttc!.cents
        htF = vatBp ? divide(ttcF * 10_000, 10_000 + vatBp) : ttcF - (op.amounts.tva?.cents ?? 0)
        vatF = ttcF - htF
      }
      const htL = convert(htF, rate.rate)
      const vatL = convert(vatF, rate.rate)
      const ttcL = htL + vatL
      const fxHt = fx(currency, htF, rate.rate)
      const fxVat = fx(currency, vatF, rate.rate)
      const fxTtc = fx(currency, htF + vatF, rate.rate)
      const settlements = op.settlements.length ? op.settlements : [{ mode: 'credit' as const, bp: 10_000 }]
      if (!op.settlements.length) note('info', ref, 'Mode de règlement non indiqué : facture comptabilisée à crédit.')
      const parts = splitByPercents(ttcL, settlements.map(s => s.bp))
      const foreignParts = splitByPercents(htF + vatF, settlements.map(s => s.bp))

      if (kind === 'achat') {
        let debitAccount: string
        let vatAccount = ACCOUNTS.tvaRecAchats
        let thirdParty = ACCOUNTS.fournisseurs
        if (c.type === 'achat_immobilisation') {
          const acc = ASSET_ACCOUNT[c.nature] ?? { asset: '24', depreciation: '284' }
          debitAccount = acc.asset
          vatAccount = ACCOUNTS.tvaRecImmo
          thirdParty = ACCOUNTS.fournisseursImmo
          const noun = op.title.match(/(?:acquisition|achat)\s+(?:d['’]une?\s+|de\s+la\s+|du\s+|des\s+|de\s+)?(?:nouve(?:au|l|lle)\s+)?([^,.;\n]+)/i)?.[1]?.trim() ?? label
          const name = noun.charAt(0).toUpperCase() + noun.slice(1)
          if (!op.asset?.lifeYears) note('warning', ref, 'Durée d’utilisation non indiquée : l’immobilisation ne sera pas amortie tant qu’elle n’est pas fournie.')
          assets.push({ label: op.piece ? `${name} — ${op.piece}` : name, account: acc.asset, depreciationAccount: acc.depreciation, gross: htL, priorDepreciation: 0, lifeYears: op.asset?.lifeYears ?? null, serviceDate: op.asset?.serviceDate ?? op.date, source: ref, piece: op.piece, dotation: 0 })
        } else {
          debitAccount = PURCHASE_ACCOUNT[c.nature] ?? ACCOUNTS.attente
          if (debitAccount === ACCOUNTS.attente) note('warning', ref, `Nature d’achat non déterminée : imputation au compte d'attente ${ACCOUNTS.attente}.`)
          if (c.nature === 'service_transport') vatAccount = ACCOUNTS.tvaRecTransport
          else if (c.type === 'achat_service') vatAccount = ACCOUNTS.tvaRecServices
          const stock = STOCK_ACCOUNT[c.nature]
          if (stock) {
            const row = stocks.get(c.nature) ?? { nature: c.nature, label: c.nature === 'stock_carburant' ? 'Carburant' : c.nature === 'stock_pieces' ? 'Pièces détachées' : c.nature === 'stock_marchandises' ? 'Marchandises' : 'Fournitures', account: stock.stock, opening: 0, purchases: 0, closing: null }
            row.purchases += htL
            stocks.set(c.nature, row)
          }
        }
        push(ref, {
          date: op.date, journal: 'AC', piece: op.piece, label: `${label}${who}`,
          lines: [D(debitAccount, htL, label, fxHt), D(vatAccount, vatL, `TVA récupérable ${label}`, fxVat), Cr(thirdParty, ttcL, `${op.counterparty ?? 'Fournisseur'} ${op.piece ?? ''}`.trim(), fxTtc)],
        })
        let openForeign = htF + vatF
        settlements.forEach((s, i) => {
          if (s.mode === 'credit') return
          openForeign -= foreignParts[i]!
          push(ref, { date: op.date, journal: treasuryJournal(s.mode), piece: op.piece, label: `Règlement ${op.piece ?? label}${who}`, lines: [D(thirdParty, parts[i]!, `Règlement ${op.piece ?? ''}`.trim(), fx(currency, foreignParts[i]!, rate.rate)), Cr(treasury(s.mode), parts[i]!, `Règlement ${op.piece ?? ''}`.trim(), fx(currency, foreignParts[i]!, rate.rate))] })
        })
        if (currency !== local && openForeign > 0 && op.piece) openItems.push({ side: 'fournisseur', piece: op.piece, counterparty: op.counterparty, currency, foreignOpen: openForeign, bookRateMicro: rate.rate, account: thirdParty })
      } else {
        const goods = /marchandises?|produits?\s+(finis|vendus)|biens/i.test(`${op.title} ${op.text}`)
        const revenue = goods ? ACCOUNTS.ventesMarchandises : ACCOUNTS.ventesServices
        const vatAccount = goods ? ACCOUNTS.tvaFactureeVentes : ACCOUNTS.tvaFactureeServices
        push(ref, {
          date: op.date, journal: 'VE', piece: op.piece, label: `${label}${who}`,
          lines: [D(ACCOUNTS.clients, ttcL, `${op.counterparty ?? 'Client'} ${op.piece ?? ''}`.trim(), fxTtc), Cr(revenue, htL, label, fxHt), Cr(vatAccount, vatL, `TVA facturée ${label}`, fxVat)],
        })
        let openForeign = htF + vatF
        settlements.forEach((s, i) => {
          if (s.mode === 'credit') return
          openForeign -= foreignParts[i]!
          push(ref, { date: op.date, journal: treasuryJournal(s.mode), piece: op.piece, label: `Encaissement ${op.piece ?? label}${who}`, lines: [D(treasury(s.mode), parts[i]!, `Encaissement ${op.piece ?? ''}`.trim(), fx(currency, foreignParts[i]!, rate.rate)), Cr(ACCOUNTS.clients, parts[i]!, `Encaissement ${op.piece ?? ''}`.trim(), fx(currency, foreignParts[i]!, rate.rate))] })
        })
        if (currency !== local && op.piece) openItems.push({ side: 'client', piece: op.piece, counterparty: op.counterparty, currency, foreignOpen: openForeign, bookRateMicro: rate.rate, account: ACCOUNTS.clients })
      }
    }

    const settlement = (side: 'client' | 'fournisseur') => {
      const amount = op.amounts.main
      if (!amount) { note('error', ref, 'Montant absent : aucune écriture possible.'); return }
      const means: Means = op.means ?? 'banque'
      if (!op.means) note('info', ref, 'Moyen de règlement non indiqué : banque retenue, à confirmer.')
      const thirdParty = side === 'client' ? ACCOUNTS.clients : ACCOUNTS.fournisseurs
      const what = side === 'client' ? 'Encaissement' : 'Règlement'
      const text = `${what}${op.refInvoice ? ` facture ${op.refInvoice}` : ''}${who}`
      if (!op.piece) note('warning', ref, `Pièce justificative à obtenir (${side === 'client' ? 'avis de crédit' : 'ordre de virement'} ou relevé bancaire)${op.refInvoice ? '' : ` ; la facture réglée n'est pas identifiée`}.`)
      if (!op.counterparty) note('info', ref, `${side === 'client' ? 'Client' : 'Fournisseur'} non nommé : imputation au compte collectif ${thirdParty}, à lettrer.`)
      if (amount.currency === local) {
        const lines = side === 'client'
          ? [D(treasury(means), amount.cents, text), Cr(thirdParty, amount.cents, text)]
          : [D(thirdParty, amount.cents, text), Cr(treasury(means), amount.cents, text)]
        push(ref, { date: op.date, journal: treasuryJournal(means), piece: op.piece ?? op.refInvoice, label: text, lines })
        return
      }
      const item = op.refInvoice ? openItems.find(i => i.side === side && i.piece === op.refInvoice) : undefined
      const book = op.rates.invoice ?? item?.bookRateMicro
      const pay = op.rates.payment ? { rate: op.rates.payment, source: 'taux indiqué' } : rateFor(amount.currency, op.date, op.rates.explicit)
      if (!book) { note('error', ref, `Taux historique de la facture ${op.refInvoice ?? '(non identifiée)'} inconnu : écart de change incalculable, écriture en attente.`); return }
      if (!pay) { note('error', ref, `Taux de change du jour du règlement manquant : écriture en attente.`); return }
      if (item && op.rates.invoice && item.bookRateMicro !== op.rates.invoice) note('warning', ref, `Le cours de facturation indiqué (${formatRate(op.rates.invoice)}) diffère du cours comptabilisé sur ${item.piece} (${formatRate(item.bookRateMicro)}).`)
      if (item && amount.cents > item.foreignOpen) note('warning', ref, `Règlement (${formatAmount(amount.cents)} ${amount.currency}) supérieur au solde ouvert de ${item.piece} (${formatAmount(item.foreignOpen)} ${amount.currency}).`)
      if (item) item.foreignOpen -= Math.min(amount.cents, item.foreignOpen)
      const cash = convert(amount.cents, pay.rate)
      const booked = convert(amount.cents, book)
      const diff = cash - booked
      const tf = fx(amount.currency, amount.cents, pay.rate)
      const bf = fx(amount.currency, amount.cents, book)
      const lines: EntryLine[] = side === 'client'
        ? [D(treasury(means), cash, text, tf), Cr(thirdParty, booked, text, bf), diff > 0 ? Cr(ACCOUNTS.gainChange, diff, 'Gain de change') : D(ACCOUNTS.perteChange, -diff, 'Perte de change')]
        : [D(thirdParty, booked, text, bf), Cr(treasury(means), cash, text, tf), diff < 0 ? Cr(ACCOUNTS.gainChange, -diff, 'Gain de change') : D(ACCOUNTS.perteChange, diff, 'Perte de change')]
      push(ref, { date: op.date, journal: treasuryJournal(means), piece: op.piece ?? op.refInvoice, label: text, lines })
      if (diff !== 0) note('info', ref, `Différence de change : ${formatAmount(Math.abs(diff))} ${local} (${formatAmount(amount.cents)} ${amount.currency} × (${formatRate(pay.rate)} − ${formatRate(book)})) en ${side === 'client' ? (diff > 0 ? 'gain' : 'perte') : (diff < 0 ? 'gain' : 'perte')}.`)
    }

    switch (c.type) {
      case 'achat_immobilisation': case 'achat_stock': case 'achat_service':
        invoice('achat'); break
      case 'vente':
        invoice('vente'); break
      case 'encaissement_client':
        settlement('client'); break
      case 'paiement_fournisseur':
        settlement('fournisseur'); break
      case 'remboursement_emprunt': {
        const capital = op.amounts.capital ?? op.amounts.main
        if (!capital) { note('error', ref, 'Montant absent : aucune écriture possible.'); break }
        const interest = op.amounts.interest
        if (!op.amounts.capital) note('warning', ref, 'Répartition capital / intérêts non indiquée : tout est porté en capital, à vérifier sur le tableau d’amortissement.')
        if (capital.currency !== local || (interest && interest.currency !== local)) { note('error', ref, 'Emprunt en devise : non pris en charge automatiquement, écriture en attente.'); break }
        const means: Means = op.means ?? 'banque'
        const total = capital.cents + (interest?.cents ?? 0)
        if (!op.piece) note('info', ref, 'Pièce justificative : avis d’échéance de la banque à joindre.')
        push(ref, { date: op.date, journal: treasuryJournal(means), piece: op.piece, label: `${label}`, lines: [D(ACCOUNTS.emprunts, capital.cents, 'Remboursement du capital'), D(ACCOUNTS.interets, interest?.cents ?? 0, 'Intérêts de l’emprunt'), Cr(treasury(means), total, label)] })
        break
      }
      case 'apport_capital': case 'emprunt_obtenu': {
        const amount = op.amounts.main
        if (!amount) { note('error', ref, 'Montant absent : aucune écriture possible.'); break }
        if (amount.currency !== local) { note('error', ref, `Montant en ${amount.currency} : taux à confirmer, écriture en attente.`); break }
        const means: Means = op.means ?? 'banque'
        if (!op.means) note('info', ref, 'Compte de trésorerie non indiqué : banque retenue, à confirmer.')
        const counterpart = c.type === 'apport_capital' ? ACCOUNTS.capital : ACCOUNTS.emprunts
        if (c.type === 'apport_capital') note('info', ref, 'Apport libéré en numéraire porté au capital (101). Si le capital était déjà souscrit, passer par 109 / 1013 : à confirmer avec les statuts.')
        if (!op.piece) note('info', ref, `Pièce justificative : ${c.type === 'apport_capital' ? 'procès-verbal ou acte de souscription et avis de crédit' : 'contrat de prêt et avis de crédit'} à joindre.`)
        push(ref, { date: op.date, journal: treasuryJournal(means), piece: op.piece, label, lines: [D(treasury(means), amount.cents, label), Cr(counterpart, amount.cents, label)] })
        break
      }
      case 'virement_interne': {
        const amount = op.amounts.main
        if (!amount) { note('error', ref, 'Montant absent : aucune écriture possible.'); break }
        if (amount.currency !== local) { note('error', ref, `Montant en ${amount.currency} : taux à confirmer, écriture en attente.`); break }
        const t = fold(`${op.title} ${op.text}`)
        const toBank = /versement[^.\n]{0,40}(especes|caisse)[^.\n]{0,30}banque|depot d.especes|de la caisse vers la banque/.test(t)
        const [from, to]: [Means, Means] = toBank ? ['caisse', 'banque'] : ['banque', 'caisse']
        // Through 585 Virements de fonds: each journal records its own side; 585 is back to zero once both are in.
        push(ref, { date: op.date, journal: treasuryJournal(from), piece: op.piece, label, lines: [D(ACCOUNTS.virementsFonds, amount.cents, label), Cr(treasury(from), amount.cents, label)] })
        push(ref, { date: op.date, journal: treasuryJournal(to), piece: op.piece, label, lines: [D(treasury(to), amount.cents, label), Cr(ACCOUNTS.virementsFonds, amount.cents, label)] })
        break
      }
      case 'reglement_etat_social': {
        const amount = op.amounts.main
        if (!amount) { note('error', ref, 'Montant absent : aucune écriture possible.'); break }
        if (amount.currency !== local) { note('error', ref, `Montant en ${amount.currency} : taux à confirmer, écriture en attente.`); break }
        const t = fold(`${op.title} ${op.text}`)
        const debt = /\btva\b/.test(t) ? ACCOUNTS.tvaDue
          : /\bcnss\b|cotisations|securite sociale|\binpp\b|\bonem\b|dettes? sociales/.test(t) ? ACCOUNTS.organismesSociaux
            : /\bipr\b|impots? sur (les )?(salaires|remunerations)|retenues?/.test(t) ? ACCOUNTS.impotsRetenus
              : /salaires|personnel/.test(t) ? ACCOUNTS.personnel
                : /benefices|impot minimum/.test(t) ? '441' : '442'
        if (debt === '442') note('warning', ref, 'Impôt ou taxe non identifié : porté au compte 442 (autres impôts et taxes), à préciser.')
        const means: Means = op.means ?? 'banque'
        if (!op.piece) note('info', ref, 'Pièce justificative : bordereau de paiement ou quittance à joindre.')
        push(ref, { date: op.date, journal: treasuryJournal(means), piece: op.piece, label, lines: [D(debt, amount.cents, label), Cr(treasury(means), amount.cents, label)] })
        break
      }
      case 'frais_bancaires': {
        const amount = op.amounts.main
        if (!amount) { note('error', ref, 'Montant absent : aucune écriture possible.'); break }
        if (amount.currency !== local) { note('error', ref, 'Frais en devise : taux à confirmer, écriture en attente.'); break }
        push(ref, { date: op.date, journal: 'BQ', piece: op.piece ?? 'Relevé bancaire', label, lines: [D(ACCOUNTS.fraisBancaires, amount.cents, label), Cr(ACCOUNTS.banque, amount.cents, label)] })
        break
      }
      case 'paie': {
        const p = op.payroll
        if (!p?.gross || !p.net) { note('error', ref, 'Paie : salaire brut ou net absent, aucune écriture possible.'); break }
        const rate = rateFor(p.currency, op.date, op.rates.explicit)
        if (!rate) { note('error', ref, `Paie en ${p.currency} : taux de change manquant, écriture en attente.`); break }
        const tax = p.incomeTax ?? 0
        const social = p.employeeSocial ?? 0
        const employer = p.employerSocial ?? 0
        if (p.gross - tax - social !== p.net) { coherent = false; reasonsPending.push('paie incohérente'); note('error', ref, `Paie incohérente : brut ${formatAmount(p.gross)} − retenues ${formatAmount(tax + social)} ≠ net ${formatAmount(p.net)}.`) }
        const g = convert(p.gross, rate.rate)
        const t = convert(tax, rate.rate)
        const s = convert(social, rate.rate)
        const n = g - t - s
        const e = convert(employer, rate.rate)
        if (n !== convert(p.net, rate.rate)) note('info', ref, `Arrondi de conversion : net retenu ${formatAmount(n)} pour équilibrer l’écriture.`)
        const f = (x: Cents) => fx(p.currency, x, rate.rate)
        push(ref, { date: op.date, journal: 'OD', piece: op.piece ?? 'Récapitulatif de paie', label: `${label} — salaires`, lines: [D(ACCOUNTS.salaires, g, 'Salaires bruts', f(p.gross)), Cr(ACCOUNTS.impotsRetenus, t, 'Retenue fiscale sur salaires', f(tax)), Cr(ACCOUNTS.organismesSociaux, s, 'Cotisations salariales', f(social)), Cr(ACCOUNTS.personnel, n, 'Salaires nets à payer', f(p.net))] })
        if (e > 0) push(ref, { date: op.date, journal: 'OD', piece: op.piece ?? 'Récapitulatif de paie', label: `${label} — charges patronales`, lines: [D(ACCOUNTS.chargesSociales, e, 'Cotisations patronales', f(employer)), Cr(ACCOUNTS.organismesSociaux, e, 'Cotisations patronales dues', f(employer))] })
        let netPaid = 0
        if (p.paidBy) {
          netPaid = n
          push(ref, { date: op.date, journal: treasuryJournal(p.paidBy), piece: op.piece ?? 'Ordre de virement des salaires', label: `${label} — paiement des salaires nets`, lines: [D(ACCOUNTS.personnel, n, 'Paiement des salaires nets', f(p.net)), Cr(treasury(p.paidBy), n, 'Paiement des salaires nets', f(p.net))] })
        } else note('info', ref, 'Paiement des salaires nets non indiqué : le net reste dû au personnel (422).')
        note('info', ref, 'Les retenues et cotisations sont reprises telles que fournies ; leurs taux légaux n’ont pas été recalculés. Ventilation par organisme (CNSS, INPP, ONEM…) à confirmer.')
        payroll = { currency: p.currency, rateMicro: p.currency === local ? null : rate.rate, gross: g, incomeTax: t, employeeSocial: s, net: n, employerSocial: e, netPaid }
        break
      }
      case 'inventaire': {
        if (dossier.inventoryMethod === 'permanent') { note('error', ref, 'Inventaire permanent : écritures de stock non générées automatiquement, à traiter par le comptable.'); break }
        if (!dossier.inventoryMethod) note('info', ref, 'Méthode d’inventaire non indiquée : écritures de l’inventaire intermittent proposées.')
        if (!op.inventory?.length) { note('error', ref, 'Valeurs du stock final absentes : aucune écriture possible.'); break }
        for (const row of op.inventory) {
          const nature = stockNatureOf(row.label)
          const s = stocks.get(nature) ?? { nature, label: row.label, account: STOCK_ACCOUNT[nature]!.stock, opening: 0, purchases: 0, closing: null }
          s.closing = (s.closing ?? 0) + row.cents
          stocks.set(nature, s)
        }
        const rows = [...stocks.values()]
        const byVariation = (pick: (s: StockRow) => Cents) => {
          const groups = new Map<string, StockRow[]>()
          for (const s of rows) {
            if (!pick(s)) continue
            const v = STOCK_ACCOUNT[s.nature]!.variation
            groups.set(v, [...(groups.get(v) ?? []), s])
          }
          return groups
        }
        const opening = byVariation(s => s.opening)
        if (opening.size) {
          const lines: EntryLine[] = []
          for (const [v, list] of opening) {
            lines.push(D(v, list.reduce((x, s) => x + s.opening, 0), 'Annulation du stock initial'))
            for (const s of list) lines.push(Cr(s.account, s.opening, `Stock initial ${s.label}`))
          }
          push(ref, { date: op.date, journal: 'OD', piece: op.piece ?? 'Inventaire physique', label: 'Inventaire — annulation du stock initial', lines })
        }
        const closing = byVariation(s => s.closing ?? 0)
        if (closing.size) {
          const lines: EntryLine[] = []
          for (const [v, list] of closing) {
            for (const s of list) lines.push(D(s.account, s.closing!, `Stock final ${s.label}`))
            lines.push(Cr(v, list.reduce((x, s) => x + (s.closing ?? 0), 0), 'Constatation du stock final'))
          }
          push(ref, { date: op.date, journal: 'OD', piece: op.piece ?? 'Inventaire physique', label: 'Inventaire — constatation du stock final', lines })
        }
        for (const s of rows) {
          const consumption = s.opening + s.purchases - (s.closing ?? 0)
          if (s.closing === null) note('warning', ref, `Stock « ${s.label} » sans valeur d’inventaire : stock final non constaté.`)
          if (consumption < 0) note('error', ref, `Stock « ${s.label} » : consommation négative (${formatAmount(consumption)}) — stock final supérieur au stock initial plus les achats. Inventaire ou achats à vérifier.`)
        }
        note('info', ref, 'Stock final repris au coût d’acquisition, selon l’inventaire physique fourni.')
        break
      }
      case 'amortissements': {
        const date = op.date ?? periodEnd
        if (!date) { note('error', ref, 'Date de l’amortissement inconnue.'); break }
        const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7))
        const dim = lastDay(y, m)
        const credits: EntryLine[] = []
        let total = 0
        for (const a of assets) {
          if (!a.lifeYears) { note('warning', ref, `« ${a.label} » : durée d’utilisation absente, pas d’amortissement.`); continue }
          let days = dim
          if (a.serviceDate) {
            if (a.serviceDate > date) continue
            if (a.serviceDate.slice(0, 7) === date.slice(0, 7)) days = dim - Number(a.serviceDate.slice(8, 10)) + 1
          }
          const monthly = days === dim ? divide(a.gross, a.lifeYears * 12) : divide(a.gross * days, a.lifeYears * 12 * dim)
          const dot = Math.max(0, Math.min(monthly, a.gross - a.priorDepreciation))
          if (days !== dim) note('info', ref, `« ${a.label} » : dotation au prorata de ${days} jour(s) sur ${dim}.`)
          a.dotation += dot
          total += dot
          credits.push(Cr(a.depreciationAccount, dot, `Amortissement ${a.label}`))
        }
        if (total > 0) push(ref, { date, journal: 'OD', piece: op.piece ?? 'Tableau des amortissements', label: 'Dotations aux amortissements du mois', lines: [D(ACCOUNTS.dotations, total, 'Dotations aux amortissements'), ...credits] })
        note('info', ref, 'Amortissement linéaire sur la durée d’utilisation, sans valeur résiduelle, mois complet sauf mise en service en cours de mois.')
        break
      }
      default: {
        const amount = op.amounts.main ?? op.amounts.ttc ?? op.amounts.ht
        const t = fold(op.text + op.title)
        if (!amount || !op.means || amount.currency !== local) { note('error', ref, 'Opération non reconnue : imputation impossible, à traiter par un comptable.'); break }
        const incoming = /encaiss|recu|recette|entree/.test(t)
        const outgoing = /pay|verse|sortie|depense|retrait/.test(t)
        if (incoming === outgoing) { note('error', ref, 'Opération non reconnue et sens du mouvement incertain : à traiter par un comptable.'); break }
        reasonsPending.push('opération non reconnue')
        note('warning', ref, `Opération non reconnue : montant porté au compte d'attente ${ACCOUNTS.attente}, à reclasser.`)
        push(ref, { date: op.date, journal: treasuryJournal(op.means), piece: op.piece, label, lines: incoming ? [D(treasury(op.means), amount.cents, label), Cr(ACCOUNTS.attente, amount.cents, label)] : [D(ACCOUNTS.attente, amount.cents, label), Cr(treasury(op.means), amount.cents, label)] })
      }
    }

    // ── Confidence (compta.md §6): measurable criteria only. Not a proof of tax compliance. ─────────────────────
    const internal = ['inventaire', 'amortissements', 'paie'].includes(c.type)
    const partyNeeded = ['achat_immobilisation', 'achat_stock', 'achat_service', 'vente', 'encaissement_client', 'paiement_fournisseur'].includes(c.type)
    const produced = entries.length > before
    const criteria = [
      { label: 'Date présente', points: op.date ? 20 : 0, max: 20 },
      { label: 'Montants présents', points: op.missing.includes('montant') || !produced ? 0 : 25, max: 25 },
      { label: 'Cohérence HT / TVA / TTC', points: coherent && produced ? 15 : 0, max: 15 },
      { label: 'Tiers identifié', points: !partyNeeded || op.counterparty ? 10 : 0, max: 10 },
      { label: 'Classement règles / modèle', points: c.agreed === true ? 20 : c.agreed === null ? 12 : 0, max: 20 },
      { label: 'Pièce justificative référencée', points: internal || op.piece || op.refInvoice ? 10 : 0, max: 10 },
    ]
    const score = criteria.reduce((s, x) => s + x.points, 0)
    confidence[ref] = { score, band: band(score), criteria }
    if (c.agreed === false) note('warning', ref, `Classement divergent : règles « ${c.rules.type} », modèle « ${c.model?.type} » — « ${c.type} » retenu par le code. À vérifier.`)
    if (score < 40) reasonsPending.push('confiance insuffisante')
    if (reasonsPending.length) {
      for (const e of entries.slice(before)) { e.status = 'pending'; e.notes.push(`En attente : ${reasonsPending.join(', ')}.`) }
      if (!op.date) note('warning', ref, 'Date absente : écritures en attente jusqu’à ce que la date soit fournie.')
    }
  }

  // ── VAT settlement for the period (proposed like any entry), only for a dossier that states its period ───────
  if (periodEnd && dossier.period) {
    const sums = new Map<string, Cents>()
    for (const e of entries) {
      if (e.status === 'pending') continue
      for (const l of e.lines) if (/^44[35]/.test(l.account)) sums.set(l.account, (sums.get(l.account) ?? 0) + l.debit - l.credit)
    }
    const collected = [...sums].filter(([a, v]) => a.startsWith('443') && v < 0).sort()
    const deductible = [...sums].filter(([a, v]) => a.startsWith('445') && v > 0).sort()
    if (collected.length || deductible.length) {
      const c = collected.reduce((s, [, v]) => s - v, 0)
      const d = deductible.reduce((s, [, v]) => s + v, 0)
      const month = new Date(Date.UTC(period!.year, period!.month - 1, 1)).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      push('TVA', {
        date: periodEnd, journal: 'OD', piece: `TVA-${period!.year}-${pad(period!.month)}`, label: `Liquidation de la TVA de ${month}`,
        lines: [
          ...collected.map(([a, v]) => D(a, -v, 'TVA collectée du mois')),
          ...(d > c ? [D(ACCOUNTS.creditTva, d - c, 'Crédit de TVA à reporter')] : []),
          ...deductible.map(([a, v]) => Cr(a, v, 'TVA déductible du mois')),
          ...(c > d ? [Cr(ACCOUNTS.tvaDue, c - d, 'TVA due')] : []),
        ],
      })
    }
  }
  void accountClass
  return { currency: local, periodStart, periodEnd, entries, anomalies, confidence, assets, stocks: [...stocks.values()], payroll, openItems, rates: dossier.rates }
}
