# 012 — Un modèle de lecture vérifié, et des factures proposées depuis les messages

Date : 2026-12-17 · Statut : appliqué (version 0.7.0) · Prolonge les ADR 010 et 011

## Contexte
Le fondateur veut que l'agent comptable traite n'importe quel exercice, pas seulement le format de `test.md`, avec
`nvidia/nemotron-3.5-super-vl:free` comme modèle de lecture, complémentaire du modèle de décision. Il veut aussi que
les messages WhatsApp deviennent des factures pour tout travail décrit, pas seulement des chargements, avec des
colonnes tirées du contexte du message.

## Choix (validés par le fondateur)
- **Lecture** : le code lit d'abord ; le modèle de lecture complète, et chaque valeur qu'il renvoie doit exister dans
  le texte, sinon elle est rejetée (`accounting/reader.ts`). Il n'est appelé que s'il peut aider. Le modèle de décision
  tranche seulement les classements incertains des règles.
- **Prix des factures proposées** : ceux écrits dans le message (vérifiés), sinon vides et complétés par une personne.
- **Création** : proposée, un clic crée le projet de facture (1 crédit) ; jamais automatique.
- **Photos** : OCR sur notre serveur, seul le texte pseudonymisé part au modèle ; aucune image envoyée (une image ne
  peut pas être pseudonymisée).

## Conséquences
- Les montants, totaux, TVA et écritures restent calculés par le code (règle 6) ; une erreur de lecture du modèle ne
  peut pas créer un chiffre absent du texte.
- Les modèles gratuits ont des quotas et des temps de réponse variables : en cas d'échec, le code continue seul et le
  dit. Mesuré : lecture 5 à 40 s selon la longueur, décision 1 à 4 s.
- Nouvelles tables et colonnes : `message_invoices`, `invoices.line_columns` (migration 9).
