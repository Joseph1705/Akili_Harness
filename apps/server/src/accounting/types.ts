/** Shapes shared by the accounting engine. Amounts are integer centimes (money.ts). */
import type { Cents } from './money.js'

export type Journal = 'AN' | 'CA' | 'AC' | 'VE' | 'BQ' | 'OD'

export const JOURNALS: Record<Journal, string> = {
  AN: 'À-nouveaux', CA: 'Caisse', AC: 'Achats', VE: 'Ventes', BQ: 'Banque', OD: 'Opérations diverses',
}

export type OpType =
  | 'achat_immobilisation' | 'achat_stock' | 'achat_service' | 'vente'
  | 'encaissement_client' | 'paiement_fournisseur' | 'remboursement_emprunt' | 'frais_bancaires'
  | 'paie' | 'inventaire' | 'amortissements'
  | 'apport_capital' | 'emprunt_obtenu' | 'virement_interne' | 'reglement_etat_social'
  | 'autre'

/** What the purchase is: decides the expense, stock or asset account. */
export type Nature =
  | 'immobilisation_transport' | 'immobilisation_machines' | 'immobilisation_informatique' | 'immobilisation_mobilier'
  | 'stock_carburant' | 'stock_pieces' | 'stock_marchandises' | 'stock_fournitures'
  | 'service_entretien' | 'service_sous_traitance' | 'service_transport' | 'service_honoraires' | 'service_loyer'
  | 'service_telecom' | 'service_assurance' | 'fournitures_non_stockees' | 'sans_objet'

export type Means = 'banque' | 'caisse'

export interface Money { cents: Cents; currency: string }

export interface ParsedOperation {
  ref: string
  title: string
  text: string
  date: string | null
  piece: string | null
  refInvoice: string | null
  counterparty: string | null
  amounts: { ht?: Money; tva?: Money; ttc?: Money; main?: Money; capital?: Money; interest?: Money }
  vatBp: number | null
  vatExempt: boolean
  settlements: Array<{ mode: Means | 'credit'; bp: number }>
  means: Means | null
  rates: { invoice?: number; payment?: number; explicit?: number }
  payroll?: { currency: string; gross: Cents | null; incomeTax: Cents | null; employeeSocial: Cents | null; net: Cents | null; employerSocial: Cents | null; paidBy: Means | null }
  inventory?: Array<{ label: string; cents: Cents }>
  asset?: { lifeYears: number | null; serviceDate: string | null }
  missing: string[]
  /** Fields the reading model supplied (checked against the text) where the code had found nothing. */
  filledByModel?: string[]
}

export interface OpeningLine { label: string; debit: Cents | null; credit: Cents | null; sideUnknown?: true }

export interface ParsedDossier {
  company: string | null
  period: { year: number; month: number } | null
  currency: string
  vatBp: number | null
  inventoryMethod: 'intermittent' | 'permanent' | null
  opening: OpeningLine[]
  openingTotal: { debit: Cents; credit: Cents } | null
  assets: Array<{ label: string; gross: Cents; depreciation: Cents; lifeYears: number | null }>
  stocks: Array<{ label: string; cents: Cents }>
  rates: Array<{ date: string; currency: string; rateMicro: number }>
  operations: ParsedOperation[]
  warnings: string[]
  /** How the operations were written: "Opération N" headings, a table, dated lines, or one block. */
  structure?: 'headers' | 'table' | 'dated' | 'single'
  /** Information to show in the controls (e.g. what the reading model added or what was rejected). */
  notes?: Array<{ opRef: string | null; message: string }>
}

/** One classified operation, ready for the entry templates. */
export interface Classified {
  op: ParsedOperation
  type: OpType
  nature: Nature
  /** Where the decision came from, and how sure each side was. */
  rules: { type: OpType; nature: Nature }
  model: { type: OpType | null; nature: Nature | null; typeProbability: number | null; natureProbability: number | null } | null
  agreed: boolean | null
}

export interface EntryLine {
  account: string
  label: string
  debit: Cents
  credit: Cents
  /** Original currency amount when the line comes from a foreign-currency document. */
  currency?: string
  foreign?: Cents
  rateMicro?: number
}

export type EntryStatus = 'proposed' | 'pending' | 'validated' | 'rejected' | 'reversed'

export interface Entry {
  key: string
  opRef: string
  date: string | null
  journal: Journal
  piece: string | null
  label: string
  lines: EntryLine[]
  status: EntryStatus
  notes: string[]
}

export interface Anomaly { level: 'error' | 'warning' | 'info'; opRef: string | null; message: string }
