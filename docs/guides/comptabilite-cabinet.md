# Guide du cabinet : l'agent comptable OHADA

Pour les experts-comptables et leurs collaborateurs. Sans jargon technique.

## Ce que fait l'agent

Vous lui donnez un dossier (balance d'ouverture, taux de change, opérations du mois) ou une seule opération.
Il **lit** les montants, **classe** chaque opération, **propose** les écritures SYSCOHADA et **prépare** les livres :
journaux, grand livre, balance, TVA, stocks, immobilisations, paie, bilan, compte de résultat, flux de trésorerie,
contrôle interne et un rapport de gestion.

Tous les calculs sont faits par l'application, jamais « devinés » par l'intelligence artificielle. L'IA donne
seulement un second avis sur la nature de chaque opération. **Rien n'est comptabilisé définitivement sans vous.**

## Mise en route (une fois)

1. **Packs d'agents** › *Comptabilité OHADA* › *Créer l'agent*.
2. **Paramètres › Données et consentements** : *Autoriser* le fournisseur externe, puis **Paramètres ›
   Intelligence artificielle** : cocher « Activer l’IA » et « Questions libres », *Enregistrer*
   (les noms connus de vos clients sont remplacés par des codes avant l'envoi). Sans cela, l'agent fonctionne quand
   même, avec ses seules règles, et vous le dit.
3. Inviter vos collaborateurs (Paramètres › Équipe) : rôle **Comptable externe** pour l'expert-comptable qui valide,
   **Opérateur** pour le collaborateur qui prépare et corrige, **Lecteur** pour le client qui consulte.

## Traiter un dossier

1. **Nouvelle session** avec l'agent comptable.
2. **Collez** le dossier dans la zone de message (Maj+Entrée pour aller à la ligne ; un long texte est accepté),
   puis **Entrée**. Copiez les tableaux depuis Word ou un éditeur de texte pour garder leurs colonnes.
3. En quelques secondes : un résumé, puis le rapport en onglets. Regardez d'abord **Contrôle interne** (pièces
   manquantes, doublons, écarts de change latents, soldes anormaux) et **Opérations** (nature retenue, accord entre
   les règles et l'IA, score de confiance).
4. Une seule opération marche aussi : « Achat de fournitures de bureau pour 116 USD TTC le 12/03/2026, TVA 16 %,
   payé en espèces. » Sans taux de change pour ce jour, l'opération reste en attente : l'agent ne l'invente pas.

## Valider

Menu **Comptabilité** › choisissez le dossier › **Écritures à valider**.

- **Valider** (expert-comptable, administrateur) : l'écriture devient définitive ; elle ne peut plus être modifiée.
- **Corriger** (aussi le collaborateur) : changer un compte, un montant, la date ; l'écriture doit rester équilibrée.
  Une correction de compte est retenue pour ce fournisseur ou ce client et proposée la prochaine fois.
- **Rejeter** avec un motif.
- **Contrepasser** une écriture validée : une écriture inverse est créée ; l'originale reste visible.
- **Valider la sélection** pour plusieurs écritures vérifiées.

Les **Livres** existent en deux vues : *provisoire* (propositions + validées) et *validées seulement*.
**Exports** : journal, grand livre et balance en Excel ou CSV.

## Les scores de confiance

| Score | Signification | Que faire |
|---|---|---|
| 90–100 % | informations claires | relire et valider |
| 70–89 % | quelques incertitudes | vérifier les points signalés |
| 40–69 % | informations incomplètes | intervenir |
| 0–39 % | inexploitable | l'écriture reste en attente |

Un bon score ne prouve pas la conformité fiscale.

## Formats acceptés

Dossier en « Opération 1, 2… », tableau d'opérations (Date, Pièce, Libellé, Montant), une opération par ligne datée,
ou simple récit. Quand le texte est difficile, l'agent fait relire par un second modèle (« modèle de lecture ») : tout
ce qu'il propose est vérifié dans votre texte ; un montant qu'il aurait calculé ou inventé est rejeté, et le rapport le
dit (onglet Contrôle interne).

## À savoir

- Le plan comptable et la TVA de 16 % sont marqués « à vérifier » tant qu'un expert ne les a pas contrôlés sur les
  textes officiels. Les comptes choisis par défaut sont listés dans `docs/accounting/OHADA_KNOWLEDGE_BASE.md`.
- Les taux légaux de paie ne sont pas recalculés : les montants fournis sont repris.
- Les documents produits sont des documents de travail, non fiscaux.
