/**
 * Job tickets read from a message (WhatsApp, e-mail): one load or service each — contract, job, truck, tonnes, ticket
 * number, date, kind — as in the field reporting system this module comes from. Two readers:
 * - `readLocally`: patterns only, no model (always available, rule 5);
 * - `normalizeModelReading`: a language model's answer, validated like any untrusted input before use (rule 6).
 * Either way the reading is a proposal: the contract, the service, the duplicates and the status are decided by code
 * (tickets/evaluate.ts), and a person chooses what is invoiced.
 */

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

export interface MessageReading {
  classification: 'job' | 'other'
  tickets: TicketFields[]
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

/** A model's answer, validated: anything malformed becomes null rather than being trusted. */
export function normalizeModelReading(raw: unknown): MessageReading {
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
  return { classification: o.classification === 'job' && tickets.length ? 'job' : 'other', tickets, suspicious: o.suspicious_instructions === true }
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
  },
}
