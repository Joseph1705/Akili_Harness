# Module comptable OHADA — documentation technique

Version 0.6.0 · Option B de `compta.md` (agent comptable spécialisé, branché sur le Harness) · ADR 011.

## Principe

> Le modèle propose, le code vérifie, l'expert valide.

| Élément | Rôle | Où |
|---|---|---|
| Lecteur du dossier | lit montants, devises, taux, pourcentages, dates, pièces, tiers, tableaux | `accounting/parse.ts` |
| Règles de classement | nature de chaque opération et de chaque achat, par mots-clés | `accounting/classify.ts` |
| Modèle de décision | second avis typé (choix + probabilité), jamais un montant | `accounting/decider.ts` |
| Modèle de lecture | relit le texte quand le code n'a pas tout trouvé ; chaque valeur vérifiée dans le texte | `accounting/reader.ts` |
| Moteur de partie double | une écriture équilibrée par modèle d'opération, en centimes entiers | `accounting/engine.ts` |
| Moteur des livres | journaux, grand livre, balance, TVA, stocks, immobilisations, paie, états, contrôles | `accounting/ledger.ts` |
| Rapport | tableaux et rapport de gestion à partir des chiffres, par règles | `accounting/report.ts` |
| Persistance et validation | dossiers, lots, écritures, décisions humaines, règles apprises | `accounting/store.ts` |
| API | écran Comptabilité, exports | `accounting/routes.ts` (`/api/accounting/*`) |
| Agent | parcours d'un message du chat | `accounting/agent.ts` |
| Argent | centimes, conversion BigInt, arrondi au demi supérieur | `accounting/money.ts` |
| Référentiel | plan OHADA (liste et recherche), sens usuel des comptes | `accounting/chart.ts` + table `acc_accounts` |

Correspondance avec les « engines » de `compta.md` §12 : Document Intelligence = `parse.ts` (+ OCR existant pour la
suite) ; Accounting Knowledge Base = `acc_accounts`, `chart.ts`, `OHADA_KNOWLEDGE_BASE.md` ; Classification Engine =
`classify.ts` + `decider.ts` ; Tax Engine = `acc_tax_rules` + modèles TVA de `engine.ts` ; Double-Entry Engine =
`engine.ts` ; Ledger Engine = `ledger.ts` ; Analytics Engine = `ledger.ts` (kpis) + `/dashboard` ; Approval Engine =
`store.ts` (valider, rejeter, corriger, contrepasser) ; Audit Engine = `audit_log` + déclencheurs.

## Intégration au Harness (sans dupliquer les services communs)

- **Agent** : pack `comptabilite-ohada` (`agents/packs.ts`). `sessions/assistant.ts` passe la main à
  `answerAccounting` quand l'agent de la session est de ce pack. Le cœur DeepSeek Harness n'est pas touché.
- **IA** : réglages et consentement de l'organisation (`ai_settings`, `consents`, règle 5), pseudonymisation
  (`ai/pseudonymize.ts`), traces (`ai_runs` avec `purpose = 'accounting'`, étapes, repli).
- **Rôles** (`auth/context.ts`) : propriétaire/admin = administrateur ; `accountant` = expert-comptable (valide) ;
  `operator` = collaborateur comptable (corrige, ne valide pas) ; `reader` = client (lecture).
- **Audit** : `accounting.batch_processed`, `entry_validated`, `entry_rejected`, `entry_corrected`, `entry_reversed`,
  `account_created`, `exported`.
- **Isolation** : `org_id` dans chaque requête ; tests d'isolation dans `accounting-flow.test.ts`.

## Parcours d'un message

1. `looksLikeAccounting` : un texte sans chiffres ni mots comptables reçoit l'aide, sans calcul.
2. `parseDossier` : en-tête (société, période, devise de tenue, TVA, méthode d'inventaire), balance d'ouverture
   (sens lu dans la colonne ; sans tabulation, sens usuel du compte), détails des immobilisations et des stocks,
   taux par date, opérations (`Opération N — …`) ou une opération unique. Ce qui manque va dans `missing` et les
   lignes ambiguës dans `warnings` — jamais deviné.
3. Classement : règles toujours ; modèle de décision si IA activée + consentement + mode externe + modèle configuré.
   Un seul appel groupé (≤ 30 questions par appel), repli sur le modèle de secours en 404/429/5xx.
   Fusion (`mergeClassification`) : le modèle est un second avis. Accord → confiance (+20 points). Désaccord sur une
   opération que les règles ont reconnue → les règles restent et l'opération est signalée à l'expert (jamais renversée
   en silence). Le modèle ne décide que là où les règles n'ont rien trouvé : opération « autre » (s'il est sûr à
   ≥ 0,75 **et** si l'opération porte ce qu'exige ce type) ou catégorie d'achat que les règles n'ont pu que supposer.
4. `buildEntries` : ouverture (journal AN), puis un modèle par type (voir ci-dessous), liquidation de TVA du mois
   (seulement pour un dossier qui annonce sa période). Toute écriture est vérifiée équilibrée et sur des comptes connus
   avant d'exister ; sinon le code lève une erreur au lieu de comptabiliser.
5. Règles apprises du cabinet (correction précédente pour le même tiers), annoncées dans les notes.
6. `buildBooks` puis `saveBatch` (même texte renvoyé : propositions non validées remplacées ; s'il existe déjà des
   écritures validées pour ce texte, les nouvelles restent en attente) puis `buildReport`.

## Formats lus et modèle de lecture (0.7.0)

Le code reconnaît : « Opération N — … », un tableau (Date / Pièce / Libellé / Montant), une opération par ligne datée,
sinon un bloc unique ; une balance d'ouverture en « PARTIE », en liste (« - Caisse : 5 000 000 ») ou en tableau sous
« Situation au… / Soldes au… » ; les cours en tableau, en phrase (« 1 USD = 2 900 CDF le 15/04/2026 ») ou sur une
ligne. Le modèle de lecture (`AKILI_OPENROUTER_MODEL_HEAVY`) n'est appelé que si `readerReason` trouve une raison
(récit à découper, date ou montant manquants, tableau illisible, ouverture ou taux introuvables). Sa réponse passe par
`checkedReading` (toute valeur absente du texte est rejetée et listée) puis `mergeReadings` (la lecture du code
l'emporte ; le modèle comble les vides ; une pièce qui est la facture réglée ou celle d'une autre opération est
écartée). Quand le modèle découpe un récit, le code relit chaque passage recopié mot pour mot.

## Modèles d'écritures

| Type | Écritures | Comptes par défaut |
|---|---|---|
| `achat_immobilisation` | AC : D immo HT, D TVA/immo, C fournisseur d'investissement TTC ; BQ/CA par part réglée | 2451/241/2442/2444, 4451, 481 |
| `achat_stock` | AC : D achat HT, D TVA/achats, C fournisseur ; BQ/CA par part réglée | 6042, 6044, 601, 6041, 6055 ; 4452 ; 401 |
| `achat_service` | idem | 624, 621, 618, 632, 622, 628, 625 ; 4454 (4453 transport) |
| `vente` | VE : D client TTC, C produit HT, C TVA facturée ; BQ/CA si payé | 411, 706 (701 marchandises), 4432 (4431) |
| `encaissement_client` / `paiement_fournisseur` | BQ/CA ; en devise : cours historique de la facture, cours du jour, écart en 756/656 | 521/571, 411/401, 756, 656 |
| `remboursement_emprunt` | BQ : D capital, D intérêts, C banque | 162, 671 |
| `frais_bancaires` | BQ : D frais, C banque | 631 |
| `paie` | OD salaires (D brut ; C retenue, cotisations salariales, net) ; OD charges patronales ; BQ paiement du net | 661, 447, 431, 422, 664 |
| `inventaire` (intermittent) | OD : annulation du stock initial (D 6033 / C 33x) ; constatation du stock final (D 33x / C 6033) | 331, 332, 333, 311 ; 6033, 6031 |
| `amortissements` | OD : D dotation, C amortissement par bien ; linéaire, mois complet, prorata si mise en service en cours de mois | 681 ; 2845, 2841, 2844 |
| `apport_capital` | BQ/CA : D trésorerie, C capital | 101 |
| `emprunt_obtenu` | BQ : D banque, C emprunt | 162 |
| `virement_interne` | BQ + CA par 585 Virements de fonds (retrait ou dépôt) | 585 |
| `reglement_etat_social` | BQ : D dette (TVA due 4441, CNSS 431, IPR 447, salaires 422, impôt 441/442), C banque | 4441, 431, 447 |
| `autre` | compte d'attente 471 si le sens est clair, sinon aucune écriture | 471 |
| liquidation TVA | OD : D TVA collectée, C TVA déductible, solde en 4441 (due) ou 4449 (crédit) | 443x, 445x, 4441, 4449 |

Règles impératives (§5) : débit = crédit (code + déclencheur de validation) ; écriture incomplète → `pending`
(date absente, doublon, confiance < 40, paie incohérente) ; montant absent ou taux manquant → aucune écriture, anomalie
`error` ; compte d'attente 471 si l'imputation est impossible ; lien vers la pièce (`piece`) ; écriture validée
non modifiable (déclencheurs `acc_entries_guard`, `acc_entry_lines_frozen`).

## Score de confiance (§6)

Date 20 · montants 25 · cohérence HT/TVA/TTC 15 · tiers identifié 10 · accord règles/modèle 20 (règles seules : 12 ;
désaccord : 0) · pièce référencée 10. Bandes : ≥ 90 proposition de validation ; 70–89 vérification ciblée ;
40–69 intervention humaine ; < 40 mise en attente. Le score ne prouve pas la conformité fiscale.

## Base de données (migration 8)

`acc_accounts` (référence `org_id NULL` en lecture seule par déclencheur + sous-comptes du cabinet),
`acc_account_history`, `acc_tax_rules` (datées, `verified`), `acc_dossiers`, `acc_batches` (texte, empreinte,
classement, résumé : opérations, immobilisations, stocks, paie, postes ouverts en devise, anomalies),
`acc_entries` / `acc_entry_lines` (centimes `bigint`, devise, montant devise, taux), `acc_learned_rules`.

## API (`/api/accounting`)

`GET /dossiers` · `GET /dossiers/:id` · `GET /dossiers/:id/entries` · `GET /dossiers/:id/books?validated=0|1` ·
`GET /dossiers/:id/dashboard` · `GET /dossiers/:id/export?kind=journal|ledger|balance&format=csv|xlsx` ·
`POST /entries/:id/validate` · `POST /entries/validate {ids}` · `POST /entries/:id/reject {reason}` ·
`PUT /entries/:id {date?, lines}` · `POST /entries/:id/reverse {date?}` · `GET|POST /accounts` · `GET /tax-rules`.

## Configuration

```
OPENROUTER_API_KEY=sk-or-…
AKILI_OPENROUTER_DECIDER_MODEL=perplexity/pplx-decider-v1.3:free
AKILI_OPENROUTER_DECIDER_FALLBACK=perplexity/pplx-decider-flash-v1.3:free   # facultatif
```

Aussi réglables dans Administration › Clés API et services › OpenRouter. Puis, dans l'organisation : Paramètres ›
Intelligence artificielle (activer) et consentement au fournisseur externe. Sans cela, l'agent fonctionne par règles
et le dit.

## Limites connues (voir `HANDOFF_ACCOUNTING.md`)

Import des pièces par OCR vers la comptabilité, export PDF, déclarations DGI, rapprochement bancaire, comptes par
défaut modifiables par cabinet, réévaluation des postes en devise à la clôture (signalée, non comptabilisée).
