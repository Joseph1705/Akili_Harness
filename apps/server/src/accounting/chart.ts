/**
 * Plan comptable général OHADA (SYSCOHADA révisé) — the reference accounts the engine uses.
 *
 * Source: Acte uniforme relatif au droit comptable et à l'information financière (AUDCIF), adopted 26 January 2017,
 * in force 1 January 2018 for personal accounts. This list is written from that chart but has NOT been checked
 * line by line against the official text (rule 12): it is stored in the database flagged "à vérifier" and every
 * report says so. A firm adds its own sub-accounts (always under an existing account); the reference stays intact.
 * The model never sees this list as instructions: it is data used by the code (compta.md §4.C).
 */

export interface Account { number: string; label: string; custom?: boolean }

export const CHART_SOURCE = 'SYSCOHADA révisé — Plan comptable général OHADA (AUDCIF du 26 janvier 2017, en vigueur au 1er janvier 2018). Liste non encore vérifiée ligne à ligne sur le texte officiel.'

const RAW = `
1|Comptes de ressources durables
10|Capital
101|Capital social
104|Compte de l'exploitant
105|Primes liées au capital social
106|Écarts de réévaluation
109|Apporteurs, capital souscrit, non appelé
11|Réserves
111|Réserve légale
112|Réserves statutaires ou contractuelles
118|Autres réserves
12|Report à nouveau
121|Report à nouveau créditeur
129|Report à nouveau débiteur
13|Résultat net de l'exercice
131|Résultat net : bénéfice
139|Résultat net : perte
14|Subventions d'investissement
15|Provisions réglementées et fonds assimilés
16|Emprunts et dettes assimilées
161|Emprunts obligataires
162|Emprunts et dettes auprès des établissements de crédit
165|Dépôts et cautionnements reçus
166|Intérêts courus
168|Autres emprunts et dettes
17|Dettes de location-acquisition
18|Dettes liées à des participations et comptes de liaison
19|Provisions pour risques et charges
2|Comptes d'actif immobilisé
21|Immobilisations incorporelles
211|Frais de développement
212|Brevets, licences, concessions et droits similaires
213|Logiciels et sites internet
215|Fonds commercial
22|Terrains
23|Bâtiments, installations techniques et agencements
231|Bâtiments sur sol propre
234|Aménagements, agencements et installations techniques
24|Matériel, mobilier et actifs biologiques
241|Matériel et outillage industriel et commercial
244|Matériel et mobilier
2441|Matériel de bureau
2442|Matériel informatique
2444|Mobilier de bureau
245|Matériel de transport
2451|Matériel automobile
2458|Autres matériels de transport
25|Avances et acomptes versés sur immobilisations
26|Titres de participation
27|Autres immobilisations financières
275|Dépôts et cautionnements versés
28|Amortissements
281|Amortissements des immobilisations incorporelles
283|Amortissements des bâtiments, installations techniques et agencements
284|Amortissements du matériel
2841|Amortissements du matériel et outillage industriel et commercial
2844|Amortissements du matériel et mobilier
2845|Amortissements du matériel de transport
29|Dépréciations des immobilisations
3|Comptes de stocks
31|Marchandises
311|Marchandises
32|Matières premières et fournitures liées
33|Autres approvisionnements
331|Matières consommables
332|Fournitures d'atelier et d'usine
333|Fournitures de magasin
334|Fournitures de bureau
335|Emballages
36|Produits finis
38|Stocks en cours de route, en consignation ou en dépôt
39|Dépréciations des stocks
4|Comptes de tiers
40|Fournisseurs et comptes rattachés
401|Fournisseurs, dettes en compte
402|Fournisseurs, effets à payer
408|Fournisseurs, factures non parvenues
409|Fournisseurs débiteurs (avances et acomptes versés)
41|Clients et comptes rattachés
411|Clients
412|Clients, effets à recevoir
416|Créances clients litigieuses ou douteuses
418|Clients, produits à recevoir
419|Clients créditeurs (avances reçues)
42|Personnel
421|Personnel, avances et acomptes
422|Personnel, rémunérations dues
428|Personnel, charges à payer et produits à recevoir
43|Organismes sociaux
431|Sécurité sociale
433|Autres organismes sociaux
438|Organismes sociaux, charges à payer et produits à recevoir
44|État et collectivités publiques
441|État, impôt sur les bénéfices
442|État, autres impôts et taxes
443|État, TVA facturée
4431|TVA facturée sur ventes
4432|TVA facturée sur prestations de services
4433|TVA facturée sur travaux
444|État, TVA due ou crédit de TVA
4441|État, TVA due
4449|État, crédit de TVA à reporter
445|État, TVA récupérable
4451|TVA récupérable sur immobilisations
4452|TVA récupérable sur achats
4453|TVA récupérable sur transport
4454|TVA récupérable sur services extérieurs et autres charges
447|État, impôts retenus à la source
4472|Impôts sur salaires retenus à la source
449|État, créances et dettes diverses
46|Associés et groupe
47|Débiteurs et créditeurs divers
471|Débiteurs et créditeurs divers (compte d'attente)
476|Charges constatées d'avance
477|Produits constatés d'avance
478|Écarts de conversion – Actif
479|Écarts de conversion – Passif
48|Créances et dettes hors activités ordinaires
481|Fournisseurs d'investissements
4812|Fournisseurs d'investissements, immobilisations corporelles
485|Créances sur cessions d'immobilisations
49|Dépréciations et provisions pour risques à court terme (tiers)
5|Comptes de trésorerie
50|Titres de placement
51|Valeurs à encaisser
52|Banques
521|Banques locales
53|Établissements financiers et assimilés
56|Banques, crédits de trésorerie et d'escompte
57|Caisse
571|Caisse siège social
58|Régies d'avances, accréditifs et virements internes
585|Virements de fonds
59|Dépréciations des titres et valeurs de trésorerie
6|Comptes de charges des activités ordinaires
60|Achats et variations de stocks
601|Achats de marchandises
602|Achats de matières premières et fournitures liées
603|Variations des stocks de biens achetés
6031|Variations des stocks de marchandises
6032|Variations des stocks de matières premières et fournitures liées
6033|Variations des stocks d'autres approvisionnements
604|Achats stockés de matières et fournitures consommables
6041|Matières consommables
6042|Matières combustibles
6043|Produits d'entretien
6044|Fournitures d'atelier, d'usine et de magasin
605|Autres achats
6051|Fournitures non stockables – Eau
6052|Fournitures non stockables – Électricité
6053|Fournitures non stockables – Autres énergies
6054|Fournitures d'entretien non stockables
6055|Fournitures de bureau non stockables
6056|Achats de petit matériel et outillage
608|Achats d'emballages
61|Transports
612|Transports sur ventes
614|Transports du personnel
618|Autres frais de transport
62|Services extérieurs
621|Sous-traitance générale
622|Locations et charges locatives
624|Entretien, réparations, remise en état et maintenance
625|Primes d'assurance
626|Études, recherches et documentation
627|Publicité, publications, relations publiques
628|Frais de télécommunications
63|Autres services extérieurs
631|Frais bancaires
632|Rémunérations d'intermédiaires et de conseils
633|Frais de formation du personnel
637|Rémunérations de personnel extérieur à l'entité
638|Autres charges externes
64|Impôts et taxes
641|Impôts et taxes directs
645|Impôts et taxes indirects
647|Pénalités, amendes fiscales
65|Autres charges
651|Pertes sur créances clients et autres débiteurs
656|Pertes de change sur créances et dettes commerciales
658|Charges diverses
66|Charges de personnel
661|Rémunérations directes versées au personnel national
663|Indemnités forfaitaires versées au personnel
664|Charges sociales
668|Autres charges sociales
67|Frais financiers et charges assimilées
671|Intérêts des emprunts
674|Autres intérêts
676|Pertes de change financières
68|Dotations aux amortissements
681|Dotations aux amortissements d'exploitation
69|Dotations aux provisions et aux dépréciations
7|Comptes de produits des activités ordinaires
70|Ventes
701|Ventes de marchandises
702|Ventes de produits finis
705|Travaux facturés
706|Services vendus
707|Produits accessoires
71|Subventions d'exploitation
72|Production immobilisée
73|Variations des stocks de biens et de services produits
75|Autres produits
756|Gains de change sur créances et dettes commerciales
758|Produits divers
77|Revenus financiers et produits assimilés
771|Intérêts de prêts et créances diverses
773|Escomptes obtenus
776|Gains de change financiers
78|Transferts de charges
79|Reprises de provisions, de dépréciations et autres
8|Comptes des autres charges et des autres produits
81|Valeurs comptables des cessions d'immobilisations
82|Produits des cessions d'immobilisations
83|Charges hors activités ordinaires
84|Produits hors activités ordinaires
85|Dotations hors activités ordinaires
86|Reprises hors activités ordinaires
87|Participation des travailleurs
89|Impôts sur le résultat
891|Impôts sur les bénéfices de l'exercice
`

export const REFERENCE_CHART: Account[] = RAW.trim().split('\n').map(line => {
  const [number, label] = line.split('|') as [string, string]
  return { number, label }
})

export function accountClass(number: string): number {
  return Number(number[0])
}

/** The side an account's balance normally falls on; 'either' for accounts that may go both ways. */
export function normalSide(number: string): 'debit' | 'credit' | 'either' {
  const c = accountClass(number)
  const two = number.slice(0, 2)
  const three = number.slice(0, 3)
  if (c === 1) return ['109', '129', '139'].includes(three) ? 'debit' : 'credit'
  if (c === 2) return two === '28' || two === '29' ? 'credit' : 'debit'
  if (c === 3) return two === '39' ? 'credit' : 'debit'
  if (c === 5) return two === '56' || two === '59' ? 'credit' : 'debit'
  if (c === 6) return three === '603' ? 'either' : 'debit'
  if (c === 7) return two === '73' ? 'either' : 'credit'
  if (c === 8) return ['81', '83', '85', '87', '89'].includes(two) ? 'debit' : 'credit'
  // Class 4: suppliers, staff, social bodies and the State are usually owed; customers and recoverable VAT owe us.
  if (['40', '42', '43', '48'].includes(two) && three !== '409' && three !== '421' && three !== '485') return 'credit'
  if (['441', '442', '443', '447', '4441', '479'].some(p => number.startsWith(p))) return 'credit'
  if (['409', '41', '421', '445', '4449', '476', '478', '485'].some(p => number.startsWith(p)) && three !== '419') return 'debit'
  if (three === '419' || three === '477') return 'credit'
  return 'either'
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Usual wordings of opening balances and documents, first match wins. Code, not model (rule 6). */
const LABEL_RULES: Array<[RegExp, string]> = [
  [/\bcaisse\b/, '571'],
  [/tva due|etat,? tva\b/, '4441'],
  [/stocks? de marchandises|^marchandises/, '31'],
  [/\b(avances?|acomptes?) (aux |verses? aux )?fournisseurs?|fournisseurs? (debiteurs?|avances?)/, '409'],
  [/fournisseurs? d.?(investissement|immobilisation)/, '481'],
  [/\bfournisseurs?\b/, '401'],
  [/\b(avances?|acomptes?) (recus? )?(des )?clients?|clients? crediteurs?/, '419'],
  [/\bclients?\b|creances? clients?/, '411'],
  [/\bbanques?\b(?!.*emprunt)/, '521'],
  [/emprunts?|dettes? financieres?/, '162'],
  [/capital( social)?\b/, '101'],
  [/resultats? anterieurs?|report a nouveau( crediteur)?/, '121'],
  [/reserves?/, '11'],
  [/dettes? sociales?|organismes? sociaux|cnss|securite sociale/, '431'],
  [/remunerations? dues?|salaires? (a payer|dus)/, '422'],
  [/dettes? fiscales?|impots? et taxes? a payer|etat,? autres impots/, '442'],
  [/tva (recuperable|deductible)/, '445'],
  [/tva (collectee|facturee)/, '443'],
  [/credit de tva/, '4449'],
  [/amortissements?/, '284'],
  [/immobilisations? corporelles?|materiels?|vehicules?/, '24'],
  [/immobilisations? incorporelles?/, '21'],
  [/stocks?/, '33'],
]

export class Chart {
  private readonly byNumber = new Map<string, Account>()

  constructor(reference: Account[], custom: Account[] = []) {
    for (const a of reference) this.byNumber.set(a.number, a)
    for (const a of custom) {
      if (!/^\d{2,12}$/.test(a.number)) throw new Error(`Numéro de compte invalide : ${a.number}`)
      if (!this.parentOf(a.number)) throw new Error(`Le compte ${a.number} doit être un sous-compte d'un compte existant.`)
      this.byNumber.set(a.number, { ...a, custom: true })
    }
  }

  get(number: string): Account | undefined { return this.byNumber.get(number) }
  exists(number: string): boolean { return this.byNumber.has(number) }
  all(): Account[] { return [...this.byNumber.values()].sort((a, b) => a.number.localeCompare(b.number)) }

  /** The nearest account above this number (521 for 52101), or undefined. */
  parentOf(number: string): Account | undefined {
    for (let n = number.length - 1; n >= 1; n--) {
      const a = this.byNumber.get(number.slice(0, n))
      if (a) return a
    }
    return undefined
  }

  /** A number the engine may post to: a known account or a sub-account of one. */
  resolvable(number: string): boolean { return this.exists(number) || (number.length > 1 && Boolean(this.parentOf(number))) }

  label(number: string): string { return this.byNumber.get(number)?.label ?? this.parentOf(number)?.label ?? 'Compte inconnu' }

  search(query: string, limit = 10): Account[] {
    const words = fold(query).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !['des', 'les', 'sur', 'aux'].includes(w))
    if (/^\d+$/.test(query.trim())) return this.all().filter(a => a.number.startsWith(query.trim())).slice(0, limit)
    return this.all()
      .map(a => ({ a, score: words.filter(w => fold(a.label).includes(w)).length }))
      .filter(x => x.score > 0)
      .sort((x, y) => y.score - x.score || x.a.number.length - y.a.number.length)
      .slice(0, limit).map(x => x.a)
  }

  /** The account a wording usually means ("Banque" -> 521), or null when unsure. */
  matchLabel(label: string): string | null {
    const t = fold(label)
    for (const [re, number] of LABEL_RULES) if (re.test(t)) return number
    return null
  }
}
