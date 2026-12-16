# Règles fiscales RDC du module

> Aucune règle ci-dessous n'est présentée comme certaine. Chaque règle porte sa source et un indicateur `verified`
> (table `acc_tax_rules`). Tant qu'il vaut `false`, les rapports le signalent (règle 12).

## Paramètres initiaux

| Code | Règle | Valeur | En vigueur | Source | Vérifiée |
|---|---|---|---|---|---|
| `TVA_TAUX_NORMAL` | TVA, taux normal | 16 % | 2012-01-01 | Ordonnance-loi n° 10/001 du 20 août 2010 portant institution de la TVA en RDC | non |

- Administration fiscale : DGI. Devise de tenue : CDF (lue dans le dossier : « Monnaie de tenue des comptes »).
  Devises de transaction : USD et autres, converties au taux fourni pour la date de l'opération.
- Les taux réduits, exonérations par catégorie, seuils et régimes (lois de finances successives) ne sont **pas**
  encore saisis : à ajouter dans `acc_tax_rules` avec leur source, leur date d'entrée en vigueur et leur fin.

## Comment le moteur traite la TVA

| Cas | Traitement |
|---|---|
| Taux indiqué sur l'opération (« TVA : 16 % ») | TVA = HT × taux, arrondi au centime ; comparée à la TVA lue si elle figure |
| Opération exonérée, hors champ, « net sans TVA » | aucune TVA (`vatExempt`) |
| TVA non mentionnée | **aucune TVA** comptabilisée et anomalie « à vérifier sur la facture » : le 16 % n'est jamais appliqué par défaut |
| Montant TTC seulement + taux | HT = TTC × 10 000 / (10 000 + taux en points de base), TVA = TTC − HT |
| TVA collectée | 4432 (services) / 4431 (ventes de biens) |
| TVA déductible | 4451 immobilisations ; 4452 achats ; 4453 transport ; 4454 services extérieurs |
| TVA non récupérable | à porter dans le coût (non automatisé : l'opération doit le dire ; sinon le dossier test.md suppose la TVA déductible) |
| Liquidation du mois | collectée − déductible → 4441 TVA due ou 4449 crédit à reporter (écriture proposée) |
| Crédits antérieurs, régularisations | jamais inventés ; seulement s'ils sont fournis |

## Ce qui n'est pas fait

- Aucune déclaration n'est déposée ; aucune facture n'est présentée comme « facture normalisée DGI » (règle 8).
- Pas de calcul des taux de paie (IPR, CNSS, INPP, ONEM) : les montants fournis sont repris tels quels.
- Pas de contrôle automatique des mentions obligatoires d'une facture (NIF, RCCM…) pour la déductibilité : le
  dossier doit l'affirmer, ou l'expert le vérifie.
