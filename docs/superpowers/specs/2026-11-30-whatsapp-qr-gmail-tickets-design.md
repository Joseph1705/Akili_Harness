# WhatsApp par QR, Gmail et file des tickets — conception

Date : 2026-11-30 · Branche : `feat/whatsapp-qr-gmail-tickets`
Origine : demande du fondateur — reprendre le système WhatsApp + IA du dépôt `Joseph1705/agentic-workflow`
(Baileys + OpenRouter), ajouter OpenRouter aux fournisseurs, un écran « Santé », et faire la même chose pour Gmail.
Le fondateur a validé l'approche dans la conversation (« option 2 : regrouper en file, l'utilisateur choisit ») puis a
demandé de terminer sans autre question : ce document consigne les décisions prises.

## Intention

Les chauffeurs et chefs de chantier envoient un message par chargement (« T80, 180 tonnes, ticket TK100, contrat
CTR080 »), par WhatsApp ou par e-mail. Aujourd'hui quelqu'un recopie ces messages à la main. Le but : l'application lit
ces messages, en tire des **tickets** (un par chargement), les range dans une **file** par contrat, et la personne
choisit quels tickets regrouper dans **une facture**. L'IA lit ; elle n'écrit jamais à personne.

## Objectifs

1. **WhatsApp par QR code** depuis l'application (pas dans un terminal), avec un bouton **« Réinitialiser »** qui coupe
   la liaison, efface la session et produit un nouveau QR.
2. **Lecture seule** : aucun message n'est envoyé (ni accusé, ni question, ni facture). Règle 7.
3. **Extraction des tickets** : contrat, job, camion, tonnes, ticket, date, type (LOAD/SERVICE), notes — comme le
   dépôt d'origine. Le modèle propose (si l'IA est activée et consentie), sinon une lecture locale par motifs
   (portage de `fallbackParsing`). Le code décide : contrat rapproché par code, quantités validées, doublons.
4. **Gmail** : mêmes tickets à partir des e-mails reçus (filtre Gmail réglable, ex. `label:tickets`), relevés
   automatiquement toutes les 2 minutes.
5. **File des tickets** : à compléter / prêts (groupés par contrat) / facturés / écartés / messages non retenus.
   La personne coche des tickets prêts d'un même contrat → **une facture brouillon** (1 crédit), lignes
   regroupées par prestation du contrat, totaux et TVA calculés par le code (règle 6), « Document non fiscal »
   (règle 8), validation humaine ensuite comme toute facture.
6. **OpenRouter** comme fournisseur de modèles (clé + modèles dans Administration › Clés API et services, bouton
   Tester), externe : consentement et pseudonymisation comme DeepSeek (règle 5).
7. **Écran Santé** : état de WhatsApp (avec QR et Réinitialiser), Gmail, IA (fournisseurs, derniers appels), file
   des tickets, travaux en arrière-plan, base de données.

## Hors périmètre / anti-objectifs

- Aucune réponse automatique, aucune confirmation par WhatsApp au superviseur : la validation se fait dans l'app.
- Pas de lecture des photos ni des pièces jointes des messages (étape suivante possible : les envoyer dans le
  circuit « documents » existant, avec OCR).
- L'ancienne intégration Meta (API Cloud, webhook, conversations, brouillons de réponse) est **retirée**.
- Une facture issue de tickets ne se présente jamais comme facture normalisée DGI.

## Approches envisagées

1. **Copier tel quel le dépôt d'origine** (feuilles Google, générateur PDF à part, confirmation par WhatsApp) :
   rejeté — doublonne la facturation, envoie des messages, contourne crédits, contrats et contrôles.
2. **Une facture par message** dans le circuit « documents » : rejeté par le fondateur (des dizaines de petites
   factures par jour).
3. **File de tickets regroupés par contrat, facture sur sélection** — retenu (choix du fondateur) : réutilise
   contrats, grille tarifaire, numérotation, crédits, contrôles et écran de validation existants.

## Décisions (prises par l'agent, à relire)

- **Bibliothèque WhatsApp** : `@whiskeysockets/baileys` **7.0.0-rc14**, figée (même famille que le dépôt d'origine,
  sans dépendance Git). Non officielle : risque de blocage du numéro par WhatsApp, signalé à l'écran.
- **Session WhatsApp** chiffrée en base (`whatsapp_sessions`, clé de l'organisation), jamais sur disque. Une seule
  instance de l'application doit tenir les liaisons WhatsApp (c'est le cas du déploiement Docker actuel).
- **Champs bloquants** d'un ticket : ticket, tonnes, contrat reconnu, prestation du contrat. Camion et job sont
  signalés s'ils manquent mais ne bloquent pas la facture.
- **Prestation** : si le contrat n'a qu'une prestation, ou une seule en tonnes, elle est choisie par le code ; sinon
  la personne la choisit dans la file.
- **Doublon** : un numéro de ticket déjà présent (hors écartés) met le nouveau ticket en « doublon ».
- **Rejet d'une facture issue de tickets** : ses tickets reviennent « prêts » (le crédit n'est pas rendu, comme
  pour les documents).
- **Gmail** : relève à partir du moment où elle est activée (pas d'historique), corps texte seulement.
- **OpenRouter** : adresse `https://openrouter.ai/api/v1` ; nom du modèle lourd obligatoire (pas de valeur par
  défaut inventée), léger facultatif. Ordre : après Claude/DeepSeek, avant le modèle local.
- **IA des tickets** : utilise le réglage existant « Lire les documents avec l'IA ». Le réglage « brouillons de
  réponse WhatsApp » disparaît.

## Ce qui reste au constructeur

Mise en page exacte de la file et de l'écran Santé dans le style existant (cartes, badges, tableaux de `theme.css`).
