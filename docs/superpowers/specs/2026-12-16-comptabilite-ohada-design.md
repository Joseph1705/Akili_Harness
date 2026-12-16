# Agent comptable OHADA (RDC) — conception

Date : 2026-12-16 · Demande : `compta.md` (option B : agent comptable spécialisé) · Cas d'essai : `test.md`
(Katanga Mining Logistics, mars 2026, données pédagogiques fictives).

## Intention

Le fondateur présente dans une semaine un agent comptable SYSCOHADA intégré au Harness. Démonstration : coller le
dossier `test.md` dans une session de chat et obtenir une comptabilité juste et vérifiable (journal, grand livre,
balance, TVA, stocks, immobilisations, paie, états financiers, contrôle interne, rapport), les écritures restant en
attente de validation humaine.

## Décisions du fondateur

- **Option B** : un agent comptable spécialisé (pack « Comptabilité OHADA »), appelable depuis le chat, branché sur les
  services communs (IA, consentement, pseudonymisation, traces, rôles, audit, stockage).
- **Modèle** : `perplexity/pplx-decider-v1.3:free` sur OpenRouter. C'est un modèle de **décision** (point d'accès
  `/api/v1/decisions`) : il répond à des questions typées (`choice`, `noul`, `score`) et ne rédige pas de texte.
- **Priorité** : le parcours du dossier d'exercice d'abord ; l'import de pièces par OCR et le reste ensuite.
- **Construire d'un trait**, plan écrit pour mémoire.

## Approches considérées

1. **Le modèle rédige la comptabilité** (modèle génératif) : refusé — règle 6, et un modèle gratuit se trompe dans les
   totaux ; de toute façon le modèle choisi ne rédige pas.
2. **Le code lit, le modèle classe, le code calcule (retenu)** : un lecteur déterministe extrait montants, taux,
   pourcentages, pièces et dates ; le décideur classe chaque opération (nature, catégorie) en un seul appel groupé ;
   un classement par règles tourne en parallèle ; le code choisit, signale les divergences et génère tout le reste.
3. **Tout par règles, sans modèle** : marche pour le cas d'essai mais ne montre pas d'IA ; conservé comme repli
   automatique (IA désactivée, sans consentement, quota gratuit atteint), toujours annoncé à l'écran.

## Conception

- `apps/server/src/accounting/` (nouveau module, aucun changement au cœur dsh) :
  `money` (centimes entiers, conversion BigInt, arrondi au demi supérieur), `chart` (référentiel OHADA en base),
  `parse` (lecture du dossier), `classify` + `decider` (règles + modèle de décision), `engine` (modèles d'écritures),
  `ledger` (journaux, grand livre, balance, TVA, stocks, immobilisations, paie, bilan, compte de résultat, TFT,
  contrôles), `report`, `store` (dossiers, lots, écritures, validation, contrepassation, règles apprises),
  `routes` (écran Comptabilité, exports CSV/Excel), `agent` (parcours du chat).
- Base : plan comptable de référence (org_id NULL) + comptes propres au cabinet avec historique ; règles fiscales
  datées (TVA 16 % « à vérifier » tant que la source n'est pas confirmée) ; écritures et lignes en centimes ;
  une écriture validée ne se modifie plus (déclencheur), elle se contrepasse.
- Rôles : propriétaire/admin = administrateur ; comptable externe = expert-comptable (valide) ; opérateur =
  collaborateur (importe, corrige, ne valide pas) ; lecteur = client (lecture).
- Chat : messages jusqu'à 60 000 caractères, zone de saisie multiligne, rapport rendu en tableaux par l'interface.
- Configuration : `AKILI_OPENROUTER_DECIDER_MODEL` (+ repli `AKILI_OPENROUTER_DECIDER_FALLBACK`) ; une clé
  OpenRouter sans modèle de chat devient valide si un modèle de décision est réglé.

## Non-objectifs (cette semaine)

Import OCR de lots de pièces vers la comptabilité, export PDF, déclaration fiscale DGI, rapprochement bancaire,
personnalisation des comptes par rôle. Documentés comme étapes suivantes dans `HANDOFF_ACCOUNTING.md`.

## Anti-objectifs

Un chiffre écrit par le modèle ; une règle fiscale non sourcée présentée comme certaine ; une écriture définitive
sans personne ; une modification silencieuse d'une écriture validée.
