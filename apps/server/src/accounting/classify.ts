/**
 * What kind of operation is this, and what was bought? Two opinions, one decision by code (rule 6):
 *   - rules: keywords of the operation's title and text (always available, no data leaves the server);
 *   - the decision model (decider.ts), when the organization allowed it.
 * When they agree, confidence rises. When they disagree, the code keeps the rules unless the model is confident AND the
 * operation carries what the model's kind needs (a payroll needs gross and net pay…); either way the operation is
 * flagged for review.
 */
import type { Classified, Nature, OpType, ParsedOperation } from './types.js'

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export const OP_TYPES: Record<OpType, string> = {
  achat_immobilisation: "Achat d'une immobilisation (véhicule, machine, matériel durable mis en service)",
  achat_stock: 'Achat de biens : marchandises, carburant, pièces, fournitures',
  achat_service: "Achat d'un service : sous-traitance, entretien, transport, honoraires, loyer",
  vente: "Facture de vente ou de prestation émise à un client",
  encaissement_client: "Encaissement d'un client (règlement d'une créance)",
  paiement_fournisseur: "Paiement d'un fournisseur (règlement d'une dette)",
  remboursement_emprunt: "Remboursement d'un emprunt (capital et intérêts)",
  frais_bancaires: 'Frais ou commissions bancaires',
  paie: 'Comptabilisation de la paie (salaires, retenues, cotisations)',
  inventaire: "Inventaire physique des stocks en fin de période",
  amortissements: 'Dotations aux amortissements des immobilisations',
  autre: 'Autre opération, à examiner par un comptable',
}

export const NATURES: Record<Nature, string> = {
  immobilisation_transport: 'Matériel de transport (camion, véhicule)',
  immobilisation_machines: 'Machines, équipements et outillage industriel',
  immobilisation_informatique: 'Matériel informatique et de bureau',
  immobilisation_mobilier: 'Mobilier de bureau',
  stock_carburant: 'Carburant, diesel, lubrifiants (stockés)',
  stock_pieces: 'Pièces détachées et fournitures d’atelier (stockées)',
  stock_marchandises: 'Marchandises destinées à la revente',
  stock_fournitures: 'Autres fournitures consommables stockées',
  service_entretien: 'Entretien, réparation et maintenance',
  service_sous_traitance: 'Sous-traitance générale',
  service_transport: 'Transport',
  service_honoraires: 'Honoraires, conseil, audit',
  service_loyer: 'Loyer et location',
  service_telecom: 'Téléphone et internet',
  service_assurance: 'Assurance',
  fournitures_non_stockees: 'Fournitures de bureau et petites fournitures non stockées',
  sans_objet: 'Sans objet (ce n’est pas un achat)',
}

export const PURCHASE_TYPES: OpType[] = ['achat_immobilisation', 'achat_stock', 'achat_service']

export function natureFits(type: OpType, nature: Nature): boolean {
  if (type === 'achat_immobilisation') return nature.startsWith('immobilisation_')
  if (type === 'achat_stock') return nature.startsWith('stock_') || nature === 'fournitures_non_stockees'
  if (type === 'achat_service') return nature.startsWith('service_')
  return nature === 'sans_objet'
}

/** The category named in the text, or null when the rules could only fall back on a default. */
function natureMatch(type: OpType, t: string): Nature | null {
  if (type === 'achat_immobilisation') {
    if (/camion|vehicule|voiture|bus|pick-?up|engin roulant|remorque/.test(t)) return 'immobilisation_transport'
    if (/ordinateur|informatique|imprimante|serveur|laptop/.test(t)) return 'immobilisation_informatique'
    if (/mobilier|meuble|bureau/.test(t)) return 'immobilisation_mobilier'
    if (/machine|equipement|outillage|groupe electrogene|compresseur/.test(t)) return 'immobilisation_machines'
    return null
  }
  if (type === 'achat_stock') {
    if (/carburant|diesel|gasoil|gazole|essence|lubrifiant|combustible|huile moteur/.test(t)) return 'stock_carburant'
    if (/pieces?|rechange|pneus?|filtres?/.test(t)) return 'stock_pieces'
    if (/marchandises?|revente/.test(t)) return 'stock_marchandises'
    if (/fournitures? de bureau|papeterie|ramettes?/.test(t)) return 'fournitures_non_stockees'
    if (/consommables?|fournitures?/.test(t)) return 'stock_fournitures'
    return null
  }
  if (type === 'achat_service') {
    if (/maintenance|entretien|reparation|garage|mecanique/.test(t)) return 'service_entretien'
    if (/sous-?traitan/.test(t)) return 'service_sous_traitance'
    if (/transport|fret|transit/.test(t)) return 'service_transport'
    if (/honoraires?|conseil|audit|avocat|expert/.test(t)) return 'service_honoraires'
    if (/loyer|location|bail/.test(t)) return 'service_loyer'
    if (/telephone|internet|telecom/.test(t)) return 'service_telecom'
    if (/assurance/.test(t)) return 'service_assurance'
    return null
  }
  return 'sans_objet'
}

const DEFAULT_NATURE: Partial<Record<OpType, Nature>> = { achat_immobilisation: 'immobilisation_machines', achat_stock: 'stock_fournitures', achat_service: 'service_sous_traitance' }

function natureOf(type: OpType, t: string): Nature {
  return natureMatch(type, t) ?? DEFAULT_NATURE[type] ?? 'sans_objet'
}

/** The rules' opinion. The title weighs first: it names the operation; the text gives the details. */
export function classifyByRules(op: ParsedOperation): { type: OpType; nature: Nature } {
  const title = fold(op.title)
  const t = fold(`${op.title}\n${op.text}`)
  const type = ((): OpType => {
    if (/inventaire|stock final/.test(title) || (op.inventory?.length && /inventaire/.test(t))) return 'inventaire'
    if (/amortissement|dotation/.test(title) || (!op.amounts.ht && !op.amounts.main && /amortissement/.test(t))) return 'amortissements'
    if (/\bpaie\b|salaires?/.test(title) || op.payroll?.gross) return 'paie'
    if (/emprunt|pret bancaire/.test(t) && /rembours|echeance|capital/.test(t)) return 'remboursement_emprunt'
    if (/frais bancaires|commissions? bancaires|agios|frais de tenue de compte/.test(t)) return 'frais_bancaires'
    if (/acquisition|immobilisation|mise en service/.test(t) || op.asset) return 'achat_immobilisation'
    if (/encaiss|client\b.{0,40}\b(regle|paie|verse|effectue)|creance/.test(t) && !/factur(e|ation) (client|d.un client)/.test(title)) return 'encaissement_client'
    if (/paiement fournisseur|reglement fournisseur|dette fournisseur|regle .{0,30}fournisseur/.test(t)) return 'paiement_fournisseur'
    if (/factur(e|ation).{0,20}client|client.{0,20}factur|\bvente\b|prestation .{0,40}\bpour\b/.test(title) || /facture client/.test(t)) return 'vente'
    const GOODS = /carburant|diesel|gasoil|pieces?|marchandises?|fournitures?|lubrifiants?|pneus?|materiaux|consommables?/
    const SERVICES = /sous-?traitan|maintenance|entretien|reparation|honoraires|loyer|location|prestation d.un|assurance/
    // "Achat de pièces… destinées au magasin de maintenance": goods named in the title outweigh a service word in the text.
    if (GOODS.test(title) && !SERVICES.test(title)) return 'achat_stock'
    if (SERVICES.test(t)) return 'achat_service'
    if (/achat|facture fournisseur|fournisseur|fournitures?/.test(t)) return 'achat_stock'
    return 'autre'
  })()
  return { type, nature: natureOf(type, t) }
}

/** Whether an operation carries what a kind of entry needs. */
export function hasWhatTypeNeeds(type: OpType, op: ParsedOperation): boolean {
  switch (type) {
    case 'achat_immobilisation': case 'achat_stock': case 'achat_service': case 'vente':
      return Boolean(op.amounts.ht || op.amounts.ttc)
    case 'encaissement_client': case 'paiement_fournisseur': case 'frais_bancaires':
      return Boolean(op.amounts.main)
    case 'remboursement_emprunt':
      return Boolean(op.amounts.capital || op.amounts.main)
    case 'paie':
      return Boolean(op.payroll?.gross && op.payroll.net)
    case 'inventaire':
      return Boolean(op.inventory?.length)
    default:
      return true
  }
}

export interface ModelOpinion { type: OpType | null; typeProbability: number | null; nature: Nature | null; natureProbability: number | null }

const CONFIDENT = 0.75

/**
 * The model is a second opinion. It confirms the rules, or raises a doubt that is flagged for the expert; it decides only
 * where the rules found nothing — an unrecognised operation (if the operation carries what the model's kind needs), or a
 * purchase whose category the rules could only default. A recognised operation is never overturned silently.
 */
export function mergeClassification(op: ParsedOperation, rules: { type: OpType; nature: Nature }, model: ModelOpinion | null): Classified {
  if (!model || !model.type) return { op, type: rules.type, nature: rules.nature, rules, model: model ? { ...model } : null, agreed: null }
  const text = fold(`${op.title}\n${op.text}`)
  let type = rules.type
  if (rules.type === 'autre' && model.type !== 'autre' && (model.typeProbability ?? 0) >= CONFIDENT && hasWhatTypeNeeds(model.type, op)) type = model.type
  const named = type === rules.type ? natureMatch(type, text) : null
  let nature: Nature = type === rules.type ? rules.nature : natureOf(type, text)
  if (!named && model.nature && natureFits(type, model.nature) && (model.natureProbability ?? 0) >= CONFIDENT) nature = model.nature
  const typeAgrees = model.type === rules.type
  const natureAgrees = !PURCHASE_TYPES.includes(rules.type) || model.nature === null || model.nature === rules.nature
  return { op, type, nature, rules, model: { ...model }, agreed: typeAgrees && natureAgrees }
}
