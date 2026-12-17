/**
 * Job tickets read from a message (WhatsApp, e-mail): one load or service each — contract, job, truck, tonnes, ticket
 * number, date, kind — as in the field reporting system this module comes from. Two readers:
 * - `readLocally`: patterns only, no model (always available, rule 5);
 * - `normalizeModelReading`: a language model's answer, validated like any untrusted input before use (rule 6).
 * Either way the reading is a proposal: the contract, the service, the duplicates and the status are decided by code
 * (tickets/evaluate.ts), and a person chooses what is invoiced.
 */
import { SourceCheck } from '../accounting/reader.js'

export interface TicketFields {
  ticket: string | null
  contract: string | null
  job: string | null
  truck: string | null
  /** Decimal with a dot, at most 3 decimals ("32.5"). */
  tonnes: string | null
  /** YYYY-MM-DD. */
  date: string | null
  kind: 'LOAD' | 'SERVICE' | null
  notes: string | null
}

/**
 * An invoice the message describes (any billable work, not only loads): columns chosen for that work, lines with what
 * the message says. A quantity or price not written in the message stays null — a person fills it (rule 6).
 */
export interface MessageInvoice {
  client: string | null
  currency: 'USD' | 'CDF' | null
  reference: string | null
  date: string | null
  columns: string[]
  lines: Array<{ description: string; quantity: string | null; unit: string | null; unit_price: string | null; values: Record<string, string> }>
  notes: string | null
}

export interface MessageReading {
  classification: 'job' | 'other'
  tickets: TicketFields[]
  invoice?: MessageInvoice | null
  /** The message contains instructions addressed to an AI (flagged for the person; never followed). */
  suspicious: boolean
}

const MAX_TICKETS = 50
const CODE = '([A-Z0-9][A-Z0-9\\-\\/]{0,30})'
const NUMBER_MARK = '\\s*(?:n[°º]\\.?|no\\.?|num[ée]ro|#)?\\s*[:\\-]?\\s*'

/** Trailing punctuation and leading markers off a value copied from free text. */
function clean(value: string): string {
  return value.replace(/^[#:\s]+/, '').replace(/[,.;:!?\s]+$/, '').trim()
}

/** First match of `keyword + code` whose code contains a digit (so "contrat de transport" is not a contract number). */
function codeAfter(text: string, keywords: string): string | null {
  const re = new RegExp(`\\b(?:${keywords})\\b${NUMBER_MARK}${CODE}`, 'gi')
  for (const m of text.matchAll(re)) {
    const value = clean(m[1]!)
    if (/\d/.test(value)) return value.toUpperCase()
  }
  return null
}

function firstMatch(text: string, re: RegExp): string | null {
  const m = re.exec(text)
  return m ? clean(m[1]!).toUpperCase() : null
}

export function decimal(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  const value = String(raw).replace(/\s/g, '').replace(',', '.')
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(value)) return null
  return Number(value) > 0 ? value : null
}

function isoDate(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCMonth() !== m - 1) return null
  return date.toISOString().slice(0, 10)
}

function dateIn(text: string): string | null {
  const fr = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(text)
  if (fr) return isoDate(Number(fr[3]), Number(fr[2]), Number(fr[1]))
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text)
  return iso ? isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3])) : null
}

function kindIn(text: string): TicketFields['kind'] {
  if (/\bservices?\b/i.test(text)) return 'SERVICE'
  if (/\b(?:load|loads|loaded|chargements?|charg[ée]s?|livraisons?|livr[ée]s?|delivered|delivery)\b/i.test(text)) return 'LOAD'
  return null
}

function readBlock(text: string): TicketFields {
  return {
    contract: codeAfter(text, 'contrat|contract|bon\\s+de\\s+commande|purchase\\s+order|p\\.?o') ?? firstMatch(text, /\b((?:CTR|BC)[-\s]?\d[A-Z0-9\-/]{0,28})\b/i),
    job: codeAfter(text, 'job|travail|chantier') ?? firstMatch(text, /\b(J\d{1,6})\b/i),
    truck: codeAfter(text, 'truck|camion|trk|v[ée]hicule|benne') ?? firstMatch(text, /\b(T\d{1,5})\b/i),
    tonnes: decimal(
      /(?<![\w.,])(\d{1,9}(?:[.,]\d{1,3})?)\s*(?:tonnes?|tons?|tonnage|t)\b/i.exec(text)?.[1]
      ?? /\b(?:tonnes?|tons?|tonnage|poids|volume)\s*[:=]?\s*(\d{1,9}(?:[.,]\d{1,3})?)/i.exec(text)?.[1]),
    ticket: codeAfter(text, 'ticket|bon\\s+de\\s+pes[ée]e') ?? firstMatch(text, /\b(TKT?[- ]?\d{1,10})\b/i),
    date: dateIn(text),
    kind: kindIn(text),
    notes: null,
  }
}

const looksLikeTicket = (t: TicketFields) => Boolean(t.ticket || t.tonnes || (t.contract && (t.truck || t.job)))

/** Patterns only: no model, nothing leaves the server. */
export function readLocally(text: string): MessageReading {
  const body = text.replace(/\r\n?/g, '\n').slice(0, 20_000)
  const whole = readBlock(body)
  // An e-mail listing the day: one ticket per paragraph; what is written once (contract, date) applies to each.
  const blocks = body.split(/\n\s*\n/).map(readBlock).filter(looksLikeTicket)
  const tickets = blocks.length >= 2
    ? blocks.map(b => ({ ...b, contract: b.contract ?? whole.contract, date: b.date ?? whole.date, kind: b.kind ?? whole.kind }))
    : looksLikeTicket(whole) ? [whole] : []
  return { classification: tickets.length ? 'job' : 'other', tickets: tickets.slice(0, MAX_TICKETS), suspicious: false }
}

/** "TK-100", "tk100", "TK 100" are the same ticket. */
export function ticketKey(ticket: string | null | undefined): string | null {
  const key = (ticket ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return key || null
}

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const value = clean(v).slice(0, max)
  return value || null
}

const RESERVED = /^(d[ée]signation|description|libell[ée]|quantit[ée]|qt[ée]|unit[ée]|prix|p\.?u\.?|montant|total|tva)$/i

/** The invoice part of a model's answer, every number and value checked against the message itself. */
export function normalizeMessageInvoice(raw: unknown, message: string): MessageInvoice | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const check = new SourceCheck(message)
  const columns = [...new Set((Array.isArray(o.columns) ? o.columns : []).map(c => text(c, 30)).filter((c): c is string => Boolean(c) && !RESERVED.test(c!)))].slice(0, 6)
  const lines = (Array.isArray(o.lines) ? o.lines : []).slice(0, 50).map(item => {
    const l = (item ?? {}) as Record<string, unknown>
    const description = text(l.description, 300)
    if (!description) return null
    const qty = check.amount('Quantité', l.quantity)
    const price = check.amount('Prix unitaire', l.unit_price)
    const raw = (l.values && typeof l.values === 'object' ? l.values : {}) as Record<string, unknown>
    // A column value must be read in the message: "Kinshasa" never appears if the message did not say it.
    const values = Object.fromEntries(columns.map(c => [c, check.text(c, raw[c], 80)]).filter((e): e is [string, string] => Boolean(e[1])))
    return {
      description, quantity: qty !== null && qty > 0 ? String(qty / 100) : null, unit: text(l.unit, 30),
      unit_price: price !== null ? (price / 100).toFixed(2) : null, values,
    }
  }).filter((l): l is NonNullable<typeof l> => l !== null)
  if (!lines.length) return null
  const used = columns.filter(c => lines.some(l => l.values[c]))
  const cur = typeof o.currency === 'string' ? o.currency.toUpperCase() : ''
  const date = typeof o.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? check.date('Date', o.date) : null
  return {
    client: check.text('Client', o.client, 120), currency: cur === 'USD' || cur === 'CDF' ? cur : null, reference: check.text('Référence', o.reference, 60),
    date, columns: used, lines, notes: typeof o.notes === 'string' && o.notes.trim() ? o.notes.trim().slice(0, 500) : null,
  }
}

/** A model's answer, validated: anything malformed becomes null rather than being trusted. */
export function normalizeModelReading(raw: unknown, message?: string): MessageReading {
  const o = (raw ?? {}) as Record<string, unknown>
  const list = Array.isArray(o.tickets) ? o.tickets : []
  const tickets = list.slice(0, MAX_TICKETS).map((item): TicketFields => {
    const t = (item ?? {}) as Record<string, unknown>
    const date = typeof t.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? isoDate(Number(t.date.slice(0, 4)), Number(t.date.slice(5, 7)), Number(t.date.slice(8, 10))) : null
    const up = (v: string | null) => v?.toUpperCase() ?? null
    return {
      ticket: up(text(t.ticket, 40)), contract: up(text(t.contract, 60)), job: up(text(t.job, 40)), truck: up(text(t.truck, 40)),
      tonnes: decimal(t.tonnes), date, kind: t.kind === 'LOAD' || t.kind === 'SERVICE' ? t.kind : null,
      notes: typeof t.notes === 'string' && t.notes.trim() ? t.notes.trim().slice(0, 500) : null,
    }
  }).filter(t => t.ticket || t.tonnes || t.contract || t.truck || t.job)
  const invoice = message !== undefined ? normalizeMessageInvoice(o.invoice, message) : null
  return { classification: o.classification === 'job' && (tickets.length || invoice) ? 'job' : 'other', tickets, invoice, suspicious: o.suspicious_instructions === true }
}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] })

/** Structured output asked of the model. */
export const TICKET_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['classification', 'tickets', 'suspicious_instructions'],
  properties: {
    classification: { type: 'string', enum: ['job', 'other'] },
    tickets: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['ticket', 'contract', 'job', 'truck', 'tonnes', 'date', 'kind', 'notes'],
        properties: {
          ticket: nullable({ type: 'string' }), contract: nullable({ type: 'string' }), job: nullable({ type: 'string' }),
          truck: nullable({ type: 'string' }), tonnes: nullable({ type: 'string' }),
          date: nullable({ type: 'string', format: 'date' }), kind: nullable({ type: 'string', enum: ['LOAD', 'SERVICE'] }),
          notes: nullable({ type: 'string' }),
        },
      },
    },
    suspicious_instructions: { type: 'boolean' },
    invoice: nullable({
      type: 'object',
      properties: {
        client: nullable({ type: 'string' }), currency: nullable({ type: 'string', enum: ['USD', 'CDF'] }), reference: nullable({ type: 'string' }),
        date: nullable({ type: 'string', format: 'date' }), notes: nullable({ type: 'string' }),
        columns: { type: 'array', items: { type: 'string' }, description: 'Colonnes utiles pour ce travail (ex. Camion, Ticket, Technicien, Heures, Lieu), 6 au plus' },
        lines: {
          type: 'array',
          items: {
            type: 'object', required: ['description', 'quantity', 'unit', 'unit_price', 'values'],
            properties: {
              description: { type: 'string' }, quantity: nullable({ type: 'string' }), unit: nullable({ type: 'string' }), unit_price: nullable({ type: 'string' }),
              values: { type: 'object', additionalProperties: { type: 'string' }, description: 'Valeur de chaque colonne pour cette ligne' },
            },
          },
        },
      },
    }),
  },
}
