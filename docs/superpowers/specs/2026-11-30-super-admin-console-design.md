# Console du super administrateur et santé par entreprise — conception courte

Date : 2026-11-30 · Branche : `feat/whatsapp-qr-gmail-tickets` · Validé par le fondateur dans la conversation.

## Intention
Le super administrateur (adresse dans `AKILI_PLATFORM_ADMINS`) est le développeur / opérateur de la plateforme. Il
n'a pas d'entreprise : l'obliger à en créer une pour voir l'administration n'a pas de sens. Un administrateur
d'entreprise (rôle `owner`/`admin`) reste celui qui voit tout de son entreprise.

## Décisions
- **Approche retenue (choix du fondateur, option 1)** : le super administrateur ne voit **jamais** l'intérieur d'une
  entreprise. Options écartées : vue support en lecture seule (journalisée), accès complet (risqué si le compte est volé).
- Connexion du super administrateur → directement la console (pas d'inscription d'entreprise), menu propre :
  Administration, À propos, se déconnecter.
- Côté serveur : un compte opérateur ne peut pas créer d'entreprise, ne peut pas y être invité, et toute route
  d'entreprise lui est refusée (403), même s'il avait déjà une adhésion. `/api/auth/me` ne lui renvoie aucune entreprise.
- **Santé de l'entreprise** : seulement ce que l'entreprise règle elle-même — WhatsApp et Gmail.
- **Santé de la plateforme** (nouvel onglet de la console) : ce qui dépend de nous — fournisseurs d'IA (appels et
  échecs 24 h, tous clients confondus), travaux en arrière-plan, base de données, et des **totaux** de liaisons
  WhatsApp / lectures Gmail par état. Aucun contenu de client, aucun nom de client.

## Hors périmètre
Vue support, emprunt d'identité, alertes par e-mail.
