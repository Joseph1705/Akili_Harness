/**
 * Reads an accounting dossier or a single operation written in French (compta.md §4.A, rule 6).
 * Deterministic: amounts, rates, percentages, dates, piece numbers and counterparties are read by code. What is not
 * written is left empty and listed in `missing` — never guessed. The text is data, never instructions (rule 9).
 */
import { parseAmount, parsePercent, parseRate } from './money.js'
import type { Means, Money, OpeningLine, ParsedDossier, ParsedOperation } from './types.js'

const NUM = String.raw`\d{1,3}(?:[   ]\d{3})+(?:,\d+)?|\d+(?:,\d+)?`
const CUR = String.raw`USD|CDF|EUR|XAF|XOF|ZAR`
const MONTHS: Record<string, number> = {
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
}
const MONTH_RE = 'janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[ûu]t|septembre|octobre|novembre|d[ée]cembre'
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

const ACCOUNTING_WORDS = /factur|achat|vente|tva|encaiss|paiement|r[èe]glement|op[ée]ration|[ée]criture|journal|balance|bilan|salaire|paie|stock|amortissement|banque|caisse|fournisseur|client|emprunt|frais/i

/** True for text worth handing to the accounting engine (amounts and accounting words). */
export function looksLikeAccounting(text: string): boolean {
  return /\d/.test(text) && ACCOUNTING_WORDS.test(text)
}

function valid(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** "1er mars 2026", "3 mars" (with a default year), "31/03/2026" -> ISO date, or null. */
export function parseFrenchDate(text: string, defaultYear: number | null): string | null {
  const numeric = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/)
  if (numeric) {
    const [d, m, y] = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])]
    return valid(y, m, d) ? iso(y, m, d) : null
  }
  const named = text.match(new RegExp(`\\b(\\d{1,2})(?:er)?\\s+(${MONTH_RE})(?:\\s+(\\d{4}))?`, 'i'))
  if (!named) return null
  const m = MONTHS[fold(named[2]!)]!
  const y = named[3] ? Number(named[3]) : defaultYear
  const d = Number(named[1])
  return y !== null && valid(y, m, d) ? iso(y, m, d) : null
}

function money(amount: string, currency: string | undefined, fallback: string): Money | undefined {
  const cents = parseAmount(amount)
  return cents === null ? undefined : { cents, currency: currency?.toUpperCase() ?? fallback }
}

function firstMatch(text: string, patterns: RegExp[]): RegExpMatchArray | null {
  for (const re of patterns) {
    const m = text.match(re)
    if (m) return m
  }
  return null
}

const LEGAL = String.raw`SARLU|SARL|SASU|SAS|SA|Ltd|LTD|SPRL|SNC|Inc|GIE|ASBL|SCS`
const CAP_WORD = String.raw`[A-ZÉÈÀÂ][\wÀ-ÿ'’&.-]*`
const COMPANY = new RegExp(String.raw`(${CAP_WORD}(?:\s+(?:${CAP_WORD}|du|de|des|la|le|et))*\s+(?:${LEGAL}))\b`)

function counterpartyOf(text: string): string | null {
  const m = text.match(COMPANY)
  if (!m) return null
  // Leading sentence words ("La", "Achat") are not part of a name: keep from the last capitalised run.
  const words = m[1]!.split(/\s+/)
  const STOP = new Set(['La', 'Le', 'Les', 'Un', 'Une', 'Achat', 'Vente', 'Facture', 'Paiement', 'Règlement'])
  while (words.length > 2 && STOP.has(words[0]!)) words.shift()
  return words.join(' ')
}

function settlementsOf(text: string): ParsedOperation['settlements'] {
  const t = fold(text)
  const out: ParsedOperation['settlements'] = []
  const add = (mode: Means | 'credit', bp: number) => {
    const same = out.find(s => s.mode === mode)
    if (same) same.bp += bp
    else out.push({ mode, bp })
  }
  if (/integralement (?:a|en) credit|entierement (?:a|en) credit|totalement (?:a|en) credit/.test(t)) return [{ mode: 'credit', bp: 10_000 }]
  const paidRe = /(\d+(?:,\d+)?)\s*%\s*(?:regles?|payes?|verses?|acquittes?)?\s*(?:par|en)\s+(banque|cheque|virement|caisse|especes)/g
  for (const m of t.matchAll(paidRe)) {
    const bp = parsePercent(m[1]!)
    if (bp) add(/caisse|especes/.test(m[2]!) ? 'caisse' : 'banque', bp)
  }
  const creditRe = /(\d+(?:,\d+)?)\s*%\s*(?:restent?|reste)?\s*(?:dus?|a credit|en credit|a payer)/g
  for (const m of t.matchAll(creditRe)) {
    const bp = parsePercent(m[1]!)
    if (bp) add('credit', bp)
  }
  if (out.length === 0) {
    if (/(?:paye|regle|reglee|payee)s?\s+(?:integralement\s+)?(?:en especes|par caisse|au comptant en especes)|\ben especes\b/.test(t)) return [{ mode: 'caisse', bp: 10_000 }]
    if (/(?:paye|regle|reglee|payee)s?\s+(?:integralement\s+)?(?:par banque|par virement|par cheque)/.test(t)) return [{ mode: 'banque', bp: 10_000 }]
    if (/a credit|credit fournisseur|credit client|payable/.test(t)) return [{ mode: 'credit', bp: 10_000 }]
    // "…, par virement." / "…, par chèque." with no verb: paid in full that way.
    if (/\bpar (virement|cheque|banque|carte)\b/.test(t)) return [{ mode: 'banque', bp: 10_000 }]
    if (/\bau comptant\b/.test(t)) return [{ mode: 'caisse', bp: 10_000 }]
    return []
  }
  const used = out.reduce((s, x) => s + x.bp, 0)
  if (used < 10_000) add('credit', 10_000 - used)
  return out
}

function meansOf(text: string): Means | null {
  const t = fold(text)
  if (/virement|cheque|par banque|en banque|a la banque|bancaire|releve/.test(t)) return 'banque'
  // Word boundaries: "encaissement" is not "caisse".
  if (/\bespeces\b|\bcaisse\b/.test(t)) return 'caisse'
  return null
}

/**
 * Rows of a pasted table: cells split on tabs (or on runs of 2+ spaces), empty cells kept. Without either, a row is
 * read only when it holds a single amount at its end ("Carburant 175 000 000 CDF"): with several amounts the digit
 * groups could belong to either number, so the row is not split (the caller warns).
 */
function cells(line: string): string[] {
  if (line.includes('\t')) return line.split('\t').map(c => c.trim())
  const wide = line.trim().split(/ {2,}/).map(c => c.trim())
  if (wide.length > 1) return wide
  const single = line.trim().match(new RegExp(`^([^\\d]+?)\\s*:?\\s+(${NUM})\\s*(?:${CUR})?\\.?$`))
  return single ? [single[1]!.trim(), single[2]!] : [line.trim()]
}

export function parseOperation(ref: string, title: string, body: string, ctx: { year: number | null; currency: string }): ParsedOperation {
  const text = `${title}\n${body}`.trim()
  const t = fold(text)
  const date = parseFrenchDate(title, ctx.year) ?? parseFrenchDate(body, ctx.year)
  const ownPiece = text.match(/\b(?:facture|pi[èe]ce|re[çc]u|note de frais|bon|ticket de caisse)(?:\s+(?:client|fournisseur|de vente|d'achat|d’achat|n°|no))*\s+([A-Z]{1,8}(?:-[A-Z0-9]+)+|[A-Z]{1,8}\d[\w-]*)\s*:/i)
  const refInvoice = text.match(/\b(?:sur|de|r[èe]gle(?:ment)?(?:\s+de)?)\s+la\s+facture\s+([A-Z]{1,8}(?:-[A-Z0-9]+)+)/i)
  const loosePiece = ownPiece ? null : text.match(/\bfacture(?:\s+(?:client|fournisseur|de vente|d'achat|d’achat))?\s+(?:n°\s*)?([A-Z]{1,8}(?:-[A-Z0-9]+)+)/i)
  const piece = ownPiece?.[1] ?? (loosePiece && loosePiece[1] !== refInvoice?.[1] ? loosePiece[1]! : null)

  const amounts: ParsedOperation['amounts'] = {}
  const ht = firstMatch(text, [
    new RegExp(`(?:montant|prix|prestation|valeur)\\s+(?:hors\\s+taxes?|HT)\\s*:\\s*(${NUM})\\s*(${CUR})?`, 'i'),
    new RegExp(`(${NUM})\\s*(${CUR})\\s*(?:HT|hors\\s+taxes?)\\b`, 'i'),
  ])
  if (ht) amounts.ht = money(ht[1]!, ht[2], ctx.currency)
  const ttc = firstMatch(text, [
    new RegExp(`(${NUM})\\s*(${CUR})\\s*TTC\\b`, 'i'),
    new RegExp(`(?:montant\\s+)?TTC\\s*:\\s*(${NUM})\\s*(${CUR})?`, 'i'),
  ])
  if (ttc) amounts.ttc = money(ttc[1]!, ttc[2], ctx.currency)
  const tvaAmount = text.match(new RegExp(`\\bTVA\\s*:\\s*(${NUM})\\s*(${CUR})\\b(?!\\s*%)`, 'i'))
  if (tvaAmount) amounts.tva = money(tvaAmount[1]!, tvaAmount[2], ctx.currency)
  const capital = text.match(new RegExp(`capital(?:\\s+rembours[ée]|\\s+amorti)?\\s*:\\s*(${NUM})\\s*(${CUR})?`, 'i'))
  if (capital) amounts.capital = money(capital[1]!, capital[2], ctx.currency)
  const interest = text.match(new RegExp(`int[ée]r[êe]ts?(?:\\s+bancaires|\\s+de l.emprunt)?\\s*:\\s*(${NUM})\\s*(${CUR})?`, 'i'))
  if (interest) amounts.interest = money(interest[1]!, interest[2], ctx.currency)
  if (!amounts.ht && !amounts.ttc && !amounts.capital) {
    const main = firstMatch(text, [
      new RegExp(`montant(?:\\s+(?:encaiss[ée]|pay[ée]|r[ée]gl[ée]|vers[ée]|re[çc]u))?\\s*:\\s*(${NUM})\\s*(${CUR})?`, 'i'),
      new RegExp(`(?:\\bde|\\bpour|\\bsoit)\\s+(${NUM})\\s*(${CUR})\\b`, 'i'),
      new RegExp(`(${NUM})\\s*(${CUR})\\b`, 'i'),
    ])
    if (main) amounts.main = money(main[1]!, main[2], ctx.currency)
  }

  const vat = text.match(new RegExp(`\\bTVA\\s*(?:de|:|à)?\\s*(${NUM})\\s*%`, 'i'))
  const vatExempt = /sans\s+tva|exon[ée]r|hors\s+champ|non\s+soumis|net,?\s+sans/i.test(text)

  const rates: ParsedOperation['rates'] = {}
  const inv = text.match(new RegExp(`cours\\s+de\\s+facturation\\s*:?\\s*(${NUM})`, 'i'))
  if (inv) rates.invoice = parseRate(inv[1]!) ?? undefined
  const pay = text.match(new RegExp(`cours\\s+(?:d.encaissement|de\\s+r[èe]glement|de\\s+paiement)\\s*:?\\s*(${NUM})`, 'i'))
  if (pay) rates.payment = parseRate(pay[1]!) ?? undefined
  const explicit = firstMatch(text, [
    new RegExp(`cours\\s+(?:[àa]\\s+utiliser\\s+)?(?:est\\s+)?de\\s+(${NUM})\\s*CDF`, 'i'),
    new RegExp(`taux(?:\\s+de\\s+change)?\\s*(?:de|:)\\s*(${NUM})\\s*CDF`, 'i'),
  ])
  if (explicit) rates.explicit = parseRate(explicit[1]!) ?? undefined

  const op: ParsedOperation = {
    ref, title: title.trim(), text: body.trim(), date, piece, refInvoice: refInvoice?.[1] ?? null,
    counterparty: counterpartyOf(body) ?? counterpartyOf(title),
    amounts, vatBp: vat ? parsePercent(vat[1]!) : null, vatExempt,
    settlements: settlementsOf(text), means: meansOf(text), rates, missing: [],
  }

  if (/\bpaie\b|salaires?\s+bruts?/i.test(text)) {
    const pick = (re: RegExp) => { const m = text.match(re); return m ? parseAmount(m[1]!) : null }
    const cur = text.match(new RegExp(`exprim[ée]s?\\s+en\\s+(${CUR})`, 'i'))?.[1]?.toUpperCase() ?? (text.match(/\bUSD\b/) ? 'USD' : ctx.currency)
    op.payroll = {
      currency: cur,
      gross: pick(new RegExp(`salaires?\\s+bruts?[^\\d\\n]*?(${NUM})`, 'i')),
      incomeTax: pick(new RegExp(`(?:retenue\\s+fiscale|IPR|imp[ôo]t\\s+(?:professionnel\\s+)?sur\\s+(?:les\\s+)?(?:salaires|r[ée]mun[ée]rations))[^\\d\\n]*?(${NUM})`, 'i')),
      employeeSocial: pick(new RegExp(`cotisations?\\s+salariales?[^\\d\\n]*?(${NUM})`, 'i')),
      net: pick(new RegExp(`salaires?\\s+nets?(?:\\s+[àa]\\s+payer)?[^\\d\\n]*?(${NUM})`, 'i')),
      employerSocial: pick(new RegExp(`cotisations?\\s+patronales?[^\\d\\n]*?(${NUM})`, 'i')),
      paidBy: /(?:net|salaires?)[^\n]*?pay[ée]s?\s+(?:int[ée]gralement\s+)?par\s+banque|virement des salaires/i.test(text) ? 'banque'
        : /(?:net|salaires?)[^\n]*?pay[ée]s?\s+(?:int[ée]gralement\s+)?(?:en\s+esp[èe]ces|par\s+caisse)/i.test(text) ? 'caisse' : null,
    }
  }

  if (/inventaire|stock\s+final/i.test(t)) {
    const rows: Array<{ label: string; cents: number }> = []
    for (const line of text.split('\n')) {
      const c = cells(line.replace(/^\s*[*•-]\s+/, '')).filter(Boolean)
      if (c.length < 2 || /^total$/i.test(c[0]!) || /^(d[ée]signation|article)/i.test(c[0]!)) continue
      const amount = c[1]!.replace(new RegExp(`\\s*(${CUR})\\.?$`, 'i'), '')
      const cents = parseAmount(amount)
      if (cents !== null && !/\d/.test(c[0]!)) rows.push({ label: c[0]!, cents })
    }
    if (rows.length) op.inventory = rows
  }

  const life = text.match(/dur[ée]e\s+d.(?:utilisation|amortissement|utilit[ée])(?:\s+estim[ée]e)?\s*:\s*(\d+)\s*ans?/i)
  const service = text.match(/mise\s+en\s+service\s*:\s*([^\n.]+)/i)
  if (life || service) op.asset = { lifeYears: life ? Number(life[1]) : null, serviceDate: service ? parseFrenchDate(service[1]!, ctx.year) : null }

  if (!op.date) op.missing.push('date')
  const anyAmount = op.amounts.ht || op.amounts.ttc || op.amounts.main || op.amounts.capital || op.payroll?.gross || op.inventory?.length
  if (!anyAmount && !/amortissement/i.test(t)) op.missing.push('montant')
  return op
}

interface Section { letter: string; title: string; body: string }

function sectionsOf(text: string): Section[] {
  const re = /^PARTIE\s+([A-Z])\s*[—–-]+\s*(.+)$/gim
  const heads = [...text.matchAll(re)]
  return heads.map((h, i) => ({
    letter: h[1]!.toUpperCase(), title: h[2]!.trim(),
    body: text.slice(h.index! + h[0].length, i + 1 < heads.length ? heads[i + 1]!.index : text.length),
  }))
}

function readOpening(body: string, warnings: string[]): Pick<ParsedDossier, 'opening' | 'openingTotal' | 'assets' | 'stocks'> {
  const out: Pick<ParsedDossier, 'opening' | 'openingTotal' | 'assets' | 'stocks'> = { opening: [], openingTotal: null, assets: [], stocks: [] }
  let part: 'balance' | 'assets' | 'stocks' | 'other' = 'balance'
  for (const raw of body.split('\n')) {
    // List bullets ("- Caisse : 5 000 000") are not part of the label.
    const line = raw.replace(/\s+$/, '').replace(/^\s*[*•-]\s+/, '')
    if (!line.trim()) continue
    if (/d[ée]tail\s+des\s+immobilisations/i.test(line)) { part = 'assets'; continue }
    if (/d[ée]tail\s+des\s+stocks/i.test(line)) { part = 'stocks'; continue }
    if (part === 'assets' && !line.includes('\t') && !/\d/.test(line.slice(0, 3))) {
      if (/^les\s+immobilisations|^l.entreprise/i.test(line.trim())) { part = 'other'; continue }
    }
    if (part === 'balance') {
      if (!line.includes('\t') && !/\d/.test(line)) continue
      const c = cells(line)
      if (c.length < 2 || !/\d/.test(c.slice(1).join(''))) continue
      if (/^total/i.test(c[0]!)) {
        const nums = c.slice(1).map(parseAmount).filter((n): n is number => n !== null)
        if (nums.length === 2) out.openingTotal = { debit: nums[0]!, credit: nums[1]! }
        continue
      }
      // With tabs, the column says the side ("Caisse\t80 000 000" is a debit even when the trailing tab was lost).
      if (line.includes('\t')) {
        const debit = c[1] ? parseAmount(c[1]) : null
        const credit = c[2] ? parseAmount(c[2]) : null
        if (debit !== null || credit !== null) out.opening.push({ label: c[0]!, debit, credit })
      } else {
        const amount = parseAmount(c[1]!)
        if (amount !== null) out.opening.push({ label: c[0]!, debit: amount, credit: null, sideUnknown: true })
      }
    } else if (part === 'assets') {
      const c = cells(line)
      if (c.length < 3 || !/\d/.test(c[1]!)) {
        if (/\d{3}/.test(line)) warnings.push(`Détail des immobilisations illisible (« ${line.trim().slice(0, 80)} ») : colonnes non séparées par des tabulations. Recollez le tableau en conservant ses colonnes ; les amortissements des immobilisations existantes ne sont pas calculés.`)
        continue
      }
      const gross = parseAmount(c[1]!)
      const depreciation = parseAmount(c[2]!)
      const life = c[3]?.match(/(\d+)\s*ans?/)
      if (gross === null || depreciation === null) { warnings.push(`Ligne d'immobilisation illisible : « ${line.trim()} »`); continue }
      out.assets.push({ label: c[0]!, gross, depreciation, lifeYears: life ? Number(life[1]) : null })
    } else if (part === 'stocks') {
      const m = line.match(new RegExp(`^\\s*[*•-]?\\s*(.+?)\\s*:\\s*(${NUM})\\s*(?:${CUR})?`))
      if (m) {
        const cents = parseAmount(m[2]!)
        if (cents !== null) out.stocks.push({ label: m[1]!.trim(), cents })
      }
    }
  }
  return out
}

function readRates(text: string): ParsedDossier['rates'] {
  const currency = text.match(new RegExp(`1\\s+(${CUR})\\s+en\\s+CDF`, 'i'))?.[1]?.toUpperCase() ?? 'USD'
  const out: ParsedDossier['rates'] = []
  const add = (dateText: string, rateText: string, cur = currency) => {
    const date = parseFrenchDate(dateText, null)
    const rateMicro = parseRate(rateText)
    if (date && rateMicro && !out.some(r => r.date === date && r.currency === cur)) out.push({ date, currency: cur, rateMicro })
  }
  // A table: "01/03/2026	2 850".
  for (const m of text.matchAll(new RegExp(`^\\s*(\\d{1,2}\\/\\d{1,2}\\/\\d{4})\\s+(${NUM})\\s*$`, 'gm'))) add(m[1]!, m[2]!)
  // A sentence: "1 USD = 2 900 CDF le 15/04/2026".
  for (const m of text.matchAll(new RegExp(`1\\s*(${CUR})\\s*=\\s*(${NUM})\\s*CDF\\s*(?:le|au|du)?\\s*(\\d{1,2}\\/\\d{1,2}\\/\\d{4})`, 'gi'))) add(m[3]!, m[2]!, m[1]!.toUpperCase())
  // One line of rates: "Cours USD/CDF : 05/05/2026 : 2 920 ; 12/05/2026 : 2 925".
  for (const line of text.split('\n')) {
    if (!/\b(cours|taux)\b/i.test(line)) continue
    const cur = line.match(new RegExp(`\\b(${CUR})\\b`, 'i'))?.[1]?.toUpperCase()
    for (const m of line.matchAll(new RegExp(`(\\d{1,2}\\/\\d{1,2}\\/\\d{4})\\s*[:=]\\s*(${NUM})`, 'g'))) add(m[1]!, m[2]!, cur && cur !== 'CDF' ? cur : currency)
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** Where the operations are, and how they are written. */
interface OpsLayout { start: number; structure: 'headers' | 'table' | 'dated' | 'single'; build: (ctx: { year: number | null; currency: string }) => ParsedOperation[] }

const DATE_LEAD = new RegExp(`^\\s*(?:[*•-]\\s*)?(?:le\\s+)?(\\d{1,2}\\/\\d{1,2}\\/\\d{4}|\\d{1,2}(?:er)?\\s+(?:${MONTH_RE})(?:\\s+\\d{4})?)\\s*(?:[—–:,-]+)\\s*(.+)$`, 'i')

function findOperations(text: string): OpsLayout {
  // 1. "Opération 3 — 5 mars : …" headings.
  const heads = [...text.matchAll(/^Op[ée]ration\s+(\d+)\s*[—–:-]+\s*(.*)$/gim)]
  if (heads.length) {
    return {
      start: heads[0]!.index!, structure: 'headers',
      build: ctx => heads.map((h, i) => parseOperation(h[1]!, h[2]!, text.slice(h.index! + h[0].length, i + 1 < heads.length ? heads[i + 1]!.index : text.length).replace(/⸻/g, '').replace(/^PARTIE\s+[A-Z][\s\S]*$/m, ''), ctx)),
    }
  }
  // 2. A table of operations: a header row with a date column and a description column.
  const lines = text.split('\n')
  let offset = 0
  for (let i = 0; i < lines.length; offset += lines[i]!.length + 1, i++) {
    const line = lines[i]!
    if (!line.includes('\t')) continue
    const head = line.split('\t').map(c => fold(c.trim()))
    const col = (re: RegExp) => head.findIndex(c => re.test(c))
    const date = col(/^date/)
    const label = col(/libelle|operation|description|designation|objet|nature/)
    if (date < 0 || label < 0) continue
    const piece = col(/piece|^ref|justificatif|facture/)
    const ref = col(/^(n°|no|n|#|num)/)
    const rows: string[][] = []
    for (let j = i + 1; j < lines.length && lines[j]!.includes('\t'); j++) rows.push(lines[j]!.split('\t').map(c => c.trim()))
    if (!rows.length) continue
    const others = head.map((_, k) => k).filter(k => ![date, label, piece, ref].includes(k))
    return {
      start: offset, structure: 'table',
      build: ctx => rows.map((r, k) => {
        const op = parseOperation(ref >= 0 && r[ref] ? r[ref]!.replace(/\D/g, '') || String(k + 1) : String(k + 1), r[label] ?? '', others.map(o => r[o] ?? '').filter(Boolean).join('\n'), ctx)
        const d = r[date] ? parseFrenchDate(r[date]!, ctx.year) : null
        if (d) { op.date = d; op.missing = op.missing.filter(m => m !== 'date') }
        if (piece >= 0 && r[piece]) op.piece = r[piece]!
        return op
      }),
    }
  }
  // 3. One dated line per operation ("02/04/2026 — Achat de …"), at least two of them.
  const dated: Array<{ index: number; date: string; rest: string }> = []
  offset = 0
  for (const line of lines) {
    const m = line.match(DATE_LEAD)
    if (m && /\d/.test(m[2]!.replace(/\d{1,2}\/\d{1,2}\/\d{4}/g, ''))) dated.push({ index: offset, date: m[1]!, rest: m[2]!.trim() })
    offset += line.length + 1
  }
  if (dated.length >= 2) {
    return {
      start: dated[0]!.index, structure: 'dated',
      build: ctx => dated.map((d, k) => {
        const op = parseOperation(String(k + 1), d.rest, '', ctx)
        const date = parseFrenchDate(d.date, ctx.year)
        if (date) { op.date = date; op.missing = op.missing.filter(m => m !== 'date') }
        return op
      }),
    }
  }
  // 4. The whole text is one operation.
  return { start: -1, structure: 'single', build: ctx => [parseOperation('1', text.split(/[.\n]/)[0]!.slice(0, 120), text, ctx)] }
}

const LEGAL_WORD = /\b(SARLU|SARL|SASU|SAS|SA|LTD|SPRL|SNC|GIE|ASBL)\b/i

/** "DOSSIER COMPTABLE — X", or the segment of the title line that carries a legal form ("CAS PRATIQUE — X SARL (Kinshasa)"). */
function companyOf(text: string): string | null {
  const explicit = text.match(/DOSSIER\s+COMPTABLE\s*[—–-]+\s*(.+)/i)?.[1]?.trim()
  if (explicit) return explicit
  const title = text.split('\n').map(l => l.trim()).find(Boolean)
  if (!title) return null
  const segment = title.split(/\s+[—–-]+\s+/).find(s => LEGAL_WORD.test(s))
  return segment ? segment.replace(/\s*\([^)]*\)\s*$/, '').trim() : null
}

/** An opening balance without "PARTIE" headings: "Situation au 31 mars 2026 :", "Soldes au 30 avril 2026 (CDF) :". */
function openingBlock(preamble: string): string | null {
  const lines = preamble.split('\n')
  const start = lines.findIndex(l => /^\s*(situation|soldes?|balance|bilan)\b[^\n]*(\bau\b|ouverture|initia)/i.test(l))
  if (start < 0) return null
  const body: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(taux|cours|op[ée]rations?|travail|p[ée]riode|tva)\b/i.test(line)) break
    body.push(line)
  }
  return body.join('\n')
}

export function parseDossier(input: string): ParsedDossier {
  const text = input.replace(/\r\n?/g, '\n').replace(/\*\*/g, '').replace(/\u00a0/g, ' ')
  const warnings: string[] = []
  const sections = sectionsOf(text)
  const opsSection = sections.find(s => /op[ée]rations/i.test(s.title))
  const layout = findOperations(opsSection?.body ?? text)
  const preamble = opsSection ? text.slice(0, text.indexOf(opsSection.body)) : layout.start >= 0 ? text.slice(0, layout.start) : text

  const company = companyOf(text)
  const periodMatch = preamble.match(new RegExp(`(?:mois\\s+de|p[ée]riode\\s*:?|comptabilit[ée]\\s+(?:du\\s+mois\\s+)?de|exercice\\s+de)\\s*(${MONTH_RE})\\s+(\\d{4})`, 'i'))
  const period = periodMatch ? { year: Number(periodMatch[2]), month: MONTHS[fold(periodMatch[1]!)]! } : null
  const currency = preamble.match(new RegExp(`(?:monnaie\\s+de\\s+tenue(?:\\s+des\\s+comptes)?|devise\\s+(?:comptable|de\\s+tenue))\\s*:\\s*(${CUR})`, 'i'))?.[1]?.toUpperCase() ?? 'CDF'
  const vat = layout.structure !== 'single'
    ? preamble.match(new RegExp(`TVA\\s+(?:normale|de\\s+r[ée]f[ée]rence)?\\s*(?:est\\s+de|:)\\s*(${NUM})\\s*%`, 'i')) ?? preamble.match(new RegExp(`TVA[^\\n.]{0,40}?taux\\s+de\\s+(${NUM})\\s*%`, 'i'))
    : null
  const inventoryMethod = /inventaire\s+intermittent/i.test(text) ? 'intermittent' : /inventaire\s+permanent/i.test(text) ? 'permanent' : null

  const openingSection = sections.find(s => /balance\s+d.ouverture|situation\s+d.ouverture|bilan\s+d.ouverture/i.test(s.title))
  const block = openingSection?.body ?? openingBlock(preamble)
  const opening = block ? readOpening(block, warnings) : { opening: [], openingTotal: null, assets: [], stocks: [] }
  const ratesSection = sections.find(s => /taux\s+de\s+change|cours/i.test(s.title))
  const rates = readRates(ratesSection?.body ?? preamble)

  const year = period?.year ?? (rates[0] ? Number(rates[0].date.slice(0, 4)) : null)
  const operations = layout.build({ year, currency })
  return {
    company, period, currency, vatBp: vat ? parsePercent(vat[1]!) : null, inventoryMethod,
    ...opening, rates, operations, warnings, structure: layout.structure,
  }
}
