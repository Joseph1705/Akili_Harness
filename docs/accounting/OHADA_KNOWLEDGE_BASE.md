# Base de connaissances OHADA du module

## Source et statut

- **Référentiel** : Système comptable OHADA révisé (SYSCOHADA), annexé à l'Acte uniforme relatif au droit comptable
  et à l'information financière (AUDCIF) adopté le 26 janvier 2017, applicable aux comptes personnels des entités à
  partir du 1er janvier 2018.
- **Statut dans le module : à vérifier.** La liste de `apps/server/src/accounting/chart.ts` (copiée dans
  `acc_accounts` à la migration 8, `verified = false`) a été écrite à partir de ce plan, mais **n'a pas encore été
  contrôlée ligne à ligne sur le texte officiel** (règle 12). Chaque rapport le rappelle. Avant usage en production,
  un expert-comptable doit vérifier numéros et intitulés et passer `verified` à vrai.
- Le plan est une **donnée** utilisée par le code ; il n'est jamais placé dans les instructions d'un modèle.

## Classes

| Classe | Intitulé |
|---|---|
| 1 | Comptes de ressources durables |
| 2 | Comptes d'actif immobilisé |
| 3 | Comptes de stocks |
| 4 | Comptes de tiers |
| 5 | Comptes de trésorerie |
| 6 | Comptes de charges des activités ordinaires |
| 7 | Comptes de produits des activités ordinaires |
| 8 | Comptes des autres charges et des autres produits |

## Choix par défaut du module (à confirmer par le cabinet)

Ces choix sont des décisions de paramétrage, pas des obligations du référentiel :

| Situation | Compte retenu | Remarque |
|---|---|---|
| Carburant stocké | achat 6042 Matières combustibles ; stock 331 Matières consommables ; variation 6033 | un sous-compte « carburant » (ex. 3311) peut être créé |
| Pièces détachées stockées | achat 6044 ; stock 332 Fournitures d'atelier et d'usine ; variation 6033 | |
| Fournitures de bureau non stockées | 6055 | exemple de `compta.md` (605) |
| Entretien et maintenance (sous-traitant) | 624 ; TVA 4454 | 621 si sous-traitance générale |
| Camion, véhicule | 2451 Matériel automobile ; amortissement 2845 | |
| Machines et équipements | 241 ; amortissement 2841 | |
| Matériel informatique et de bureau (global) | 244 ; amortissement 2844 | 2442 / 2444 pour un achat détaillé |
| Fournisseur d'immobilisation | 481 Fournisseurs d'investissements | présenté en « dettes circulantes HAO » au bilan |
| Prestation de services vendue | 706 ; TVA facturée 4432 | 701 / 4431 pour des marchandises |
| Écart de change sur créance ou dette commerciale | 756 gain / 656 perte | 776 / 676 pour les opérations financières |
| Emprunt bancaire ; intérêts | 162 ; 671 | |
| Paie | brut 661 ; retenue fiscale 447 ; cotisations salariales et patronales 431 ; net 422 ; charges patronales 664 | ventilation par organisme (CNSS, INPP, ONEM) à confirmer |
| Dettes sociales / fiscales d'ouverture (globales) | 431 / 442 | à ventiler |
| Report à nouveau (« résultats antérieurs ») | 121 | |
| Compte d'attente | 471 | à solder avant clôture |
| Liquidation de TVA | 4441 TVA due / 4449 crédit de TVA à reporter | |
| Dotations | 681 | sous-comptes 681x selon le plan officiel |

## Sens usuels (contrôle des soldes anormaux)

`chart.ts › normalSide` : classe 1 créditeur (sauf 109, 129, 139) ; classe 2 débiteur (28, 29 créditeurs) ;
classe 3 débiteur (39 créditeur) ; classe 5 débiteur (56, 59 créditeurs) ; classe 6 débiteur (603 dans les deux sens) ;
classe 7 créditeur (73 dans les deux sens) ; classe 4 selon le compte (fournisseurs, personnel, organismes sociaux,
État créditeurs ; clients, TVA récupérable, avances fournisseurs débiteurs).

## Personnalisation par cabinet

`POST /api/accounting/accounts` (propriétaire ou administrateur) crée un **sous-compte** d'un compte existant
(ex. 52101 « Banque X USD » sous 521). Historique dans `acc_account_history`. Le plan de référence est en lecture
seule (déclencheur `acc_accounts_reference_locked`).

## États financiers

Compte de résultat et bilan suivent les rubriques du SYSCOHADA révisé (TA… XI ; AD… BS ; CA… DT), calculées par
préfixe de compte dans `ledger.ts`. Le tableau des flux est établi par la méthode directe à partir des seuls
mouvements de trésorerie (classe 5) ; c'est une présentation simplifiée, à compléter pour une liasse officielle.
