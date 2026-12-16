# Plan — agent comptable OHADA

Conception : `docs/superpowers/specs/2026-12-16-comptabilite-ohada-design.md`. Branche `feat/comptabilite-ohada`.
Chaque tâche : test qui échoue, code, `pnpm test` / `pnpm typecheck` verts.

1. **Argent et référentiel** — `money.ts` (lecture des montants français, centimes, conversion, arrondi) ;
   migration 8 (comptes, historique, règles fiscales, dossiers, lots, écritures, lignes, règles apprises,
   déclencheurs d'immuabilité) ; `chart.ts` (plan OHADA de référence, recherche, sous-comptes du cabinet).
2. **Lecture du dossier** — `parse.ts` : en-tête, balance d'ouverture, détails immobilisations et stocks, taux,
   opérations (montants, TVA, répartition des règlements, pièces, tiers, paie, inventaire). Test sur `test.md`.
3. **Classement** — `classify.ts` (règles) ; `decider.ts` (OpenRouter `/decisions`, un appel groupé, repli flash,
   testé contre un faux serveur HTTP) ; fusion et score de confiance.
4. **Écritures** — `engine.ts` : un modèle par nature d'opération, partie double vérifiée, attente si incomplet,
   compte d'attente 471. Test : chaque écriture du cas d'essai.
5. **Livres et états** — `ledger.ts` : journaux, grand livre, balance, TVA, stocks, immobilisations, paie,
   bilan, compte de résultat, TFT, contrôles. Test : chiffres de référence du cas d'essai.
6. **Rapport et chat** — `report.ts`, `agent.ts`, pack disponible, routage dans `sessions/assistant.ts`,
   messages longs.
7. **Persistance et écran** — `store.ts`, `routes.ts` (dossiers, écritures, valider/rejeter/modifier/contrepasser,
   tableau de bord, exports) ; pages web Comptabilité et rendu du rapport dans la session.
8. **Configuration** — variables du modèle de décision, catalogue Administration, `.env.example`.
9. **Docs** — `ACCOUNTING_MODULE.md`, `OHADA_KNOWLEDGE_BASE.md`, `TAX_RULES_DRC.md`, `ACCOUNTING_TESTS.md`,
   `HANDOFF_ACCOUNTING.md`, ADR 011, guide cabinet.
10. **Vérification** — `pnpm test`, `pnpm typecheck`, construction Docker, `.env` local corrigé.
