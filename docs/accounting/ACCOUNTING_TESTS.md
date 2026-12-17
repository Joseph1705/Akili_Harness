# Tests du module comptable

Lancer : `pnpm test` (PostgreSQL de développement requis : `pnpm dev:db`). Fichiers : `apps/server/tests/accounting-*.test.ts`.
Aucun test ne dépend d'une réponse d'un vrai modèle : le modèle de décision est un faux serveur OpenRouter local.
Cas de référence : `fixtures/accounting/katanga-mars-2026.md` (copie de `test.md`, données pédagogiques fictives).

## Chiffres de référence du cas Katanga (mars 2026, CDF), calculés à la main puis vérifiés par les tests

| Élément | Montant |
|---|---|
| Camion TR-001 : 220 000 USD × 2 850 | 627 000 000 + TVA 100 320 000 |
| Gain de change op. 7 : 80 000 USD × (2 875 − 2 860) | 1 200 000 (756) |
| Paie au cours de 2 900 | brut 203 000 000 ; net 182 700 000 ; patronales 24 360 000 |
| Dotations de mars | 47 116 666,66 (dont camion 10 450 000) |
| TVA collectée / déductible achats / déductible immobilisations | 126 296 000 / 43 502 400 / 100 320 000 |
| Crédit de TVA | 17 526 400 |
| Chiffre d'affaires HT | 789 350 000 |
| Résultat avant impôt | 294 983 333,34 |
| Banque au 31/03 | 943 072 160 |
| Clients / Fournisseurs (401) / Fournisseurs d'investissement (481) | 916 846 000 / 514 024 560 / 363 660 000 |
| Total du bilan | 4 787 327 893,34 (actif = passif) |
| Flux : opérationnel / investissement / financement | +96 732 160 / −363 660 000 / −40 000 000 |

## Autres cas d'essai (0.7.0)

| Cas | Format | Résultat attendu (CDF) | Test |
|---|---|---|---|
| Boutique Lumière, avril 2026 | lignes datées, ouverture en liste, cours dans une phrase | résultat 3 600 000 ; banque 56 580 000 ; bilan 112 996 000 | `accounting-exercises.test.ts` |
| Services Techniques Kasaï, mai 2026 | tableau d'opérations, ouverture en tableau, cours sur une ligne | résultat 26 054 800 ; banque 83 827 300 ; bilan 131 733 700 | `accounting-exercises.test.ts` |
| Kivu Fresh, juin 2026 | récit libre (découpé par le modèle de lecture) | résultat 1 000 000 ; banque 1 160 000 | `accounting-reader*.test.ts` |
| Factures depuis un message | réparation (colonnes Technicien, Lieu) ; chargements sans contrat | prix du message seulement, sinon vides | `tickets-flow.test.ts` |

## Couverture de la liste de `compta.md` §13

| Cas demandé | Test |
|---|---|
| Facture fournisseur avec TVA | engine › ops 2, 3, 8 |
| Facture fournisseur exonérée | engine › « does not apply VAT when … exempt » |
| Facture client avec TVA ; vente à crédit | engine › ops 4 et 10 |
| Vente / achat en espèces | engine › exemple de `compta.md` (fournitures payées en espèces, journal CA) |
| Achat payé par banque | engine › op 1 (50 %), op 3 (30 %) |
| Frais bancaires ; relevé bancaire | engine › op 11 |
| Facture sans date | engine › « keeps an operation without date pending » |
| Facture sans montant | engine › « creates no entry without an amount » ; flow › « explains what is missing » |
| Document illisible / texte non comptable | flow (aide renvoyée) ; parse › `looksLikeAccounting` ; parse › tableau sans tabulations |
| Facture en USD avec comptabilité en CDF | engine › ops 1, 2, 3, 4, 8, 10 (taux par date), op 12 (taux indiqué) |
| Taux manquant | engine › « keeps a USD operation pending when no rate » |
| Facture potentiellement dupliquée | engine › « flags a potentially duplicated invoice » |
| Écriture déséquilibrée | flow › correction déséquilibrée refusée (400) ; base : déclencheur de validation |
| Correction humaine (et apprentissage) | flow › « accepts a balanced correction … learns » |
| Annulation et contrepassation | flow › « validate … reverses it » ; rejet : API |
| Balance générale | ledger › « balanced trial balance » ; flow › livres du dossier |
| Arrondis | money › demi supérieur ; engine › op 14 (3 333 333,33) ; split des règlements |
| Conversions de devises | money › `convert` ; engine › op 7 |
| Périodes comptables | parse › période ; engine › liquidation de TVA seulement avec période ; prorata des amortissements |
| Droits d'accès | flow › opérateur et lecteur ne valident pas (403), lecteur lit |
| Isolation des entreprises | flow › une autre organisation reçoit 404 et une liste vide |
| Traçabilité | flow › journal d'audit ; base › lignes validées non modifiables |
| Modèle de décision | decider › requête typée, pseudonymisation, repli, refus ; flow › un seul appel, trace `ai_runs` |
| Règle 5 | flow › IA désactivée : aucun appel sortant, classement par règles annoncé |
| Bouton « Tester » | decider › réponses en clair (OK, limite, modèle introuvable) |
