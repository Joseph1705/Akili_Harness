# 011 — Agent comptable OHADA : le code lit et calcule, un modèle de décision classe

Date : 2026-12-16 · Statut : appliqué (version 0.6.0) · Prolonge l'ADR 008

## Contexte
Le fondateur veut un agent comptable SYSCOHADA (RDC) dans le Harness (`compta.md`, option B : agent spécialisé
connecté au Harness, sans architecture parallèle), démontré sur un dossier mensuel complet (`test.md`). Il choisit le
modèle OpenRouter `perplexity/pplx-decider-v1.3:free`, un **modèle de décision** : il répond à des questions typées
(choix, oui/non, score) par le point d'accès `/decisions` et ne rédige pas de texte.

## Options
1. Un modèle génératif rédige les écritures et les états : contraire à la règle 6, totaux non fiables (modèles
   gratuits), impossible avec le modèle choisi.
2. **Le code lit le dossier et calcule tout ; le modèle de décision classe chaque opération ; des règles classent en
   parallèle ; le code tranche et signale les désaccords.**
3. Règles seules : suffisant pour le cas d'essai, sans IA ; conservé comme repli.

## Choix
Option 2, repli automatique sur l'option 3 (IA désactivée, sans consentement, quota atteint), toujours annoncé.
Un module `apps/server/src/accounting/` ; un pack d'agent ; les services communs du Harness (consentement,
pseudonymisation, traces, rôles, audit, base) ; aucune modification du cœur dsh (règle 1).

## Conséquences
- Les montants, conversions, TVA, équilibres et états ne dépendent d'aucune réponse de modèle (règle 6) ; les tests
  non plus.
- Les écritures sont des propositions ; une écriture validée est figée par la base et ne se corrige que par
  contrepassation ; validation réservée à l'expert-comptable et aux administrateurs.
- Plan OHADA et TVA en base, marqués « à vérifier » tant qu'un expert ne les a pas contrôlés sur les textes (règle 12).
- Questions libres à l'agent comptable : nécessitent un modèle génératif en plus (étape suivante).
- Description : `docs/accounting/ACCOUNTING_MODULE.md`.
