# Passation — module comptable OHADA (0.6.0)

## Ce qui est fait et testé

- Agent « Comptabilité OHADA » (pack `comptabilite-ohada`) appelable depuis le chat ; dossier complet ou opération
  unique ; rapport en tableaux (journal, grand livre, balance, TVA, stocks, immobilisations, paie, bilan, compte de
  résultat, flux de trésorerie, contrôle interne, rapport de gestion).
- Lecture déterministe, classement règles + modèle de décision OpenRouter (consentement, pseudonymisation, traces,
  repli), partie double en centimes, score de confiance, anomalies.
- Persistance, validation humaine, correction, rejet, contrepassation, règles apprises, audit, isolation, rôles.
- Écran Comptabilité (tableau de bord, écritures, livres provisoires / validés, exports Excel et CSV).
- Tests : `apps/server/tests/accounting-*.test.ts` (voir `ACCOUNTING_TESTS.md`).

## Ajouté en 0.7.0

- Modèle de lecture vérifié, formats d'exercice variés, quatre nouvelles natures d'opération (voir `ACCOUNTING_MODULE.md`).
- Factures proposées depuis les messages, avec colonnes adaptées (`tickets/read.ts`, `tickets/routes.ts › /proposals`,
  onglet Tickets › Factures proposées (IA)).
- Vérifié en réel (modèles OpenRouter gratuits, données fictives) : 4 exercices, résultats exacts ; le contrôle a
  rejeté les montants calculés par le modèle (TVA, TTC) et un numéro de pièce mal attribué.

## Pas encore fait (par ordre de valeur)

1. **Import de pièces** (PDF, photos, Excel, relevés) vers la comptabilité : réutiliser `documents/extract.ts` et
   l'OCR existant, une pièce = une opération lue par `parseDossier`, traitement par lots (100 factures) en tâche de
   fond (`jobs.ts`) avec un statut par pièce (« analysée » / « non exploitable »).
2. **Vérification du plan OHADA** sur le texte officiel par un expert, puis `verified = true` ; idem pour la TVA.
3. **Comptes par défaut modifiables par cabinet** (`ACCOUNTS`, `PURCHASE_ACCOUNT`… d'`engine.ts` vers une table).
4. **Export PDF** des livres (pdfkit est déjà une dépendance).
5. **Écarts de conversion à la clôture** (478/479) : aujourd'hui calculés et signalés, pas comptabilisés.
6. Taux réduits, exonérations et régimes RDC datés dans `acc_tax_rules` ; TVA non récupérable automatisée.
7. Rapprochement bancaire, lettrage des tiers, périodes clôturées (verrou par mois).
8. Questions libres à l'agent comptable (« explique l'opération 7 ») : demande un modèle génératif en plus du modèle
   de décision ; l'agent répond aujourd'hui par l'aide et par ses commandes `/balance`, `/tva`.

## Points d'attention

- **Modèle gratuit** `perplexity/pplx-decider-v1.3:free` : quotas d'OpenRouter ; en cas de refus (429), le secours
  flash est essayé puis le classement se fait par règles, et le chat le dit. Les montants n'en dépendent jamais.
- **Tableaux collés sans tabulations** : les lignes à un seul montant sont lues ; le détail des immobilisations
  (plusieurs montants par ligne) ne peut pas l'être sans séparateur et est signalé. Coller depuis un éditeur de texte
  ou Word conserve les tabulations.
- Le même texte renvoyé remplace les propositions non validées de son lot (pas de doublon dans les livres).
- Un dossier = le nom de la société lu dans l'en-tête ; sans en-tête, le dossier de la session ou « Opérations saisies
  dans le chat ».

## Démarrer

`docker compose up -d --build` (migration 8 appliquée au démarrage). Réglages : `OPENROUTER_API_KEY`,
`AKILI_OPENROUTER_DECIDER_MODEL`, `AKILI_OPENROUTER_DECIDER_FALLBACK`. Dans l'organisation : Paramètres ›
Intelligence artificielle (activer) + consentement « fournisseur externe ». Créer l'agent : Packs d'agents ›
Comptabilité OHADA. Guide : `docs/guides/comptabilite-cabinet.md`.
