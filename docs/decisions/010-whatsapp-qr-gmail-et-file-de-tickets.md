# 010 — WhatsApp par QR code, Gmail et file de tickets

Date : 2026-11-30 · Statut : appliqué (version 0.5.0) · Remplace la partie WhatsApp de l'ADR 008

## Contexte
Les chauffeurs et chefs de chantier envoient un message par chargement (« T80, 180 tonnes, ticket TK100, contrat
CTR080 »), par WhatsApp ou par e-mail. Le fondateur veut que l'application lise ces messages, comme le prototype
`agentic-workflow` (Baileys + OpenRouter), et en prépare les factures, sans jamais écrire à personne. Il veut relier
WhatsApp en scannant un QR code dans l'application, avec un bouton pour recommencer quand le QR code doit être
renouvelé, OpenRouter parmi les fournisseurs d'IA, et un écran « Santé ».

## Options
1. **Garder l'API Cloud officielle de Meta** (webhook, numéro WhatsApp Business) : pas de QR code, application Meta à
   créer et à faire vérifier, et un numéro ne peut plus servir dans l'application WhatsApp du téléphone.
2. **Liaison type WhatsApp Web (Baileys), lecture seule** : QR code scanné depuis le téléphone, le numéro reste
   utilisable normalement. Protocole non officiel : WhatsApp peut suspendre un numéro jugé abusif.
3. Copier le prototype tel quel (Google Sheets, PDF à part, réponses et confirmations par WhatsApp) : doublonne la
   facturation, contourne contrats, crédits et contrôles, et envoie des messages (règle 7).

## Choix
Option 2, à la demande du fondateur, l'ancienne intégration Meta est retirée. Garde-fous :
- **Lecture seule** : le pilote WhatsApp n'a aucune fonction d'envoi ; ni accusé de lecture, ni présence « en ligne »,
  ni historique du téléphone.
- **Session chiffrée en base** avec la clé de l'organisation, jamais sur disque ; « Réinitialiser » déconnecte
  l'appareil, efface la session et affiche un nouveau QR code. Le QR code n'est montré qu'aux administrateurs.
- **Tri local avant toute IA** : un message sans chiffres ni mots du métier (salutations, conversations
  personnelles) est mis de côté sans passer par un modèle, puis effacé après 7 jours.
- **Le modèle propose, le code décide** (règle 6) : contrat reconnu par sa référence ou son bon de commande,
  prestation de la grille tarifaire, doublons, statut. Sans IA (ou si elle échoue), lecture locale par motifs.
- **Facture sur choix d'une personne** : les tickets prêts d'un même contrat sont regroupés ; la personne coche ceux
  à facturer ; une facture brouillon (1 crédit), une ligne par prestation, puis validation comme toute facture
  (« Document non fiscal », règle 8). Rejeter ce brouillon remet ses tickets dans la file.
- **Gmail** : mêmes tickets à partir des e-mails correspondant à un filtre, lus toutes les 2 minutes à partir de
  l'activation (jamais l'historique), corps du texte seulement.
- **OpenRouter** : fournisseur externe compatible OpenAI (consentement et pseudonymisation), nom du modèle choisi
  par l'opérateur, après Claude et DeepSeek dans l'ordre de repli.

## Conséquences
- Une seule instance de l'application doit tenir les liaisons WhatsApp (c'est le cas du déploiement Docker).
- Dépendance figée : `@whiskeysockets/baileys` 7.0.0-rc14 (préversion) ; toute montée de version se teste sur une
  branche dédiée, comme pour `dsh`.
- Le risque de suspension du numéro est affiché à l'écran ; conseil : un numéro dédié aux tickets.
