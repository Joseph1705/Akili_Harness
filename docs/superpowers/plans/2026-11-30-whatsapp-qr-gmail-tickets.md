# Plan — WhatsApp par QR, Gmail, file des tickets, OpenRouter, Santé

Conception : `docs/superpowers/specs/2026-11-30-whatsapp-qr-gmail-tickets-design.md`.
Méthode : test qui échoue d'abord, puis le code ; `pnpm test` + `pnpm typecheck` verts avant de dire « fini ».

## Tâche 1 — Schéma (migration 7)
- Supprimer `whatsapp_messages`, `whatsapp_conversations`, l'index `connections_whatsapp_phone` ; révoquer les
  connexions WhatsApp Meta ; expirer les approbations `whatsapp.send` en attente.
- `ai_settings` : retirer `whatsapp_drafts`. `ai_runs.purpose` : ajouter `ticket`.
- Nouvelles tables : `whatsapp_sessions`, `inbound_messages`, `job_tickets`, `intake_settings`.
- `invoices.source` : ajouter `tickets`.

## Tâche 2 — Lecture des tickets (`tickets/parse.ts`, `tickets/read.ts`)
- Tests : lecture locale (motifs du dépôt d'origine), normalisation de la réponse du modèle, consignes cachées.
- Travail de fond `read_ticket` : message → tickets (IA si autorisée, sinon locale), contrat rapproché, doublons,
  statut calculé par le code.

## Tâche 3 — WhatsApp par QR (`connectors/whatsapp-link.ts`)
- Pilote remplaçable (Baileys en vrai, faux pilote en test). Démarrer → QR (SVG) ; ouvert → connecté ; message reçu →
  `inbound_messages` + travail `read_ticket` ; déconnexion par le téléphone → session effacée ; Réinitialiser.
- Tests : QR visible, connexion, message → ticket, doublon ignoré, réinitialisation, droits, isolement.

## Tâche 4 — Gmail (`connectors/gmail-intake.ts`)
- Réglage (activer, filtre) ; relève périodique dans la boucle du travailleur ; corps texte → `inbound_messages`.
- Tests avec le faux Google : tickets créés, pas de doublon, portée manquante signalée.

## Tâche 5 — File et facture (`tickets/routes.ts`)
- Liste groupée, modification (statut recalculé), écarter / remettre, facture depuis une sélection d'un contrat
  (lignes par prestation, 1 crédit, idempotente), rejet de facture → tickets prêts.

## Tâche 6 — OpenRouter
- Config `OPENROUTER_API_KEY`, `AKILI_OPENROUTER_MODEL_HEAVY`/`_LIGHT` ; fournisseur compatible OpenAI ; ordre ;
  section de l'administration + Tester ; statut IA.

## Tâche 7 — Santé (`health.ts` + page `/sante`)
- Point d'accès de l'organisation : WhatsApp, Gmail, IA, file, travaux, base.

## Tâche 8 — Retrait de l'ancien WhatsApp Meta
- Webhook, conversations, brouillons, approbation `whatsapp.send`, section Meta, faux Meta, page Conversations.

## Tâche 9 — Interface
- Page « Tickets » (file), page « Santé », carte WhatsApp QR (Santé + Paramètres › Connecteurs), réglage Gmail,
  navigation. Style existant.

## Tâche 10 — Vérification et documentation
- `pnpm test`, `pnpm typecheck`, build web ; README/guide ; version 0.5.0.
