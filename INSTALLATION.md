# Installer Akili sur son ordinateur — guide pas à pas

Pour **Moïse Kikontwe**, de la part de Joseph. Ce guide part d'un ordinateur vide et va jusqu'à une démonstration
complète : connexion, tickets reçus par **WhatsApp** et par **Gmail**, lecture par l'**IA (OpenRouter)**, facture.
Compte environ 1 h la première fois (dont 15 min de téléchargements). Fais les étapes dans l'ordre.

> Tout ce que tu saisis pendant les essais doit être **fictif** (noms de clients, numéros, montants). Aucune donnée
> réelle de client, ni dans l'application, ni dans des captures d'écran.

---

## 0. Ce qu'il te faut

| Quoi | Pourquoi |
|---|---|
| Un ordinateur Windows 10/11, macOS ou Linux, 8 Go de RAM au moins, 10 Go libres | Docker fait tourner l'application, la base de données et le serveur web |
| Une connexion Internet | Téléchargements, WhatsApp, Gmail, IA |
| Un téléphone avec WhatsApp | Pour scanner le QR code. **De préférence un numéro de test**, pas ton numéro personnel (voir l'étape 7) |
| Un compte Gmail | Pour la partie e-mails et pour créer l'identifiant Google |
| Les identifiants SMTP | **Demande-les à Joseph** (étape 3). Ils servent à envoyer les codes de connexion par e-mail |

---

## 1. Installer les logiciels

### 1.1 Git
- Windows : télécharge et installe <https://git-scm.com/download/win> (garde les options par défaut).
- macOS : ouvre le Terminal et tape `git --version` ; s'il manque, macOS propose de l'installer.
- Vérifie dans un terminal (Windows : « Git Bash » ou « PowerShell ») :

```bash
git --version
```

### 1.2 Docker Desktop
- Télécharge <https://www.docker.com/products/docker-desktop/> et installe-le.
- Windows : accepte l'activation de **WSL 2** si l'installeur la propose, puis **redémarre** l'ordinateur.
- Ouvre Docker Desktop et attends que l'icône (la baleine) indique **« Engine running »**. Docker doit rester ouvert
  pendant toute l'utilisation d'Akili.
- Vérifie :

```bash
docker --version
docker compose version
```

> Node.js et pnpm ne sont **pas** nécessaires pour ce guide : Docker construit tout. (Ils ne servent qu'aux
> développeurs qui modifient le code, voir la fin du `README.md`.)

---

## 2. Récupérer le code

Dans un terminal, place-toi dans le dossier où tu veux le projet (par exemple tes Documents), puis :

```bash
git clone --recurse-submodules -b main https://github.com/Joseph1705/Akili_Harness.git
cd Akili_Harness
```

- `-b main` : la branche à jour pour la présentation.
- `--recurse-submodules` : télécharge aussi le moteur DeepSeek Harness (dossier `vendor/`).
- Le dépôt est public : aucun compte GitHub n'est nécessaire pour le télécharger.

---

## 3. Le fichier de réglages `.env`

Ce fichier contient les réglages et les secrets de **ton** installation. Il n'est **jamais** envoyé sur GitHub.

1. Copie le modèle prévu pour un ordinateur :

```bash
cp .env.local.example .env
```

2. Ouvre `.env` avec un éditeur de texte (Bloc-notes, VS Code…) et règle ces lignes :

```env
APP_DOMAIN=:80
ACME_EMAIL=local@example.com
POSTGRES_PASSWORD=akili-local
AKILI_BRAND_NAME=Akili
# Ton adresse et celle de Joseph : ces adresses ouvrent la console de la plateforme (super administrateur).
AKILI_PLATFORM_ADMINS=ton.adresse@gmail.com,josephprods@gmail.com
AKILI_SUPPORT_EMAIL=josephprods@gmail.com
# Crédits offerts à chaque nouvelle entreprise (1 crédit = 1 facture générée).
AKILI_SIGNUP_CREDITS=10
```

   - Les adresses de `AKILI_PLATFORM_ADMINS` sont séparées par une virgule, **sans espace**. Vérifie le `@` de chaque
     adresse.

3. **Envoi des codes de connexion (SMTP)** : demande à Joseph les 5 valeurs suivantes et ajoute-les à la fin de `.env` :

```env
SMTP_HOST=
SMTP_PORT=
SMTP_USER=
SMTP_PASSWORD=
MAIL_FROM=
```

   - Ne les envoie à personne d'autre et ne les colle jamais dans une capture d'écran ou un message public.
   - **En attendant de les avoir**, laisse ces lignes absentes : l'application marche quand même, et le code de
     connexion s'affiche dans le journal (étape 5).

---

## 4. Lancer l'application

Toujours dans le dossier `Akili_Harness`, Docker Desktop ouvert :

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build
```

- La première fois, cela prend 5 à 15 minutes (téléchargement et construction). Les fois suivantes, quelques secondes.
- Vérifie que tout tourne :

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml ps
```

  Tu dois voir `app` (healthy), `db` (healthy) et `caddy`.
- Ouvre **<http://localhost:8080>** dans ton navigateur.

> Pour taper moins : sous Git Bash, macOS ou Linux, crée un raccourci
> `alias akili='docker compose -f docker-compose.yml -f docker-compose.local.yml'`, puis `akili ps`, `akili logs app`…

---

## 5. Se connecter

Il n'y a pas de mot de passe : on reçoit un **code à 6 chiffres** valable 10 minutes.

1. Sur <http://localhost:8080>, tape ton adresse e-mail, puis « Recevoir un code de connexion ».
2. Le code arrive :
   - **par e-mail** si le SMTP est réglé (regarde aussi les courriers indésirables) ;
   - **sinon dans le journal** de l'application :

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml logs app | grep "code de connexion"
```

3. Trop d'essais à la suite bloquent quelques minutes (protection) : patiente, ou utilise une autre adresse.

### Deux sortes de comptes — important pour la présentation
| Compte | Qui | Ce qu'il voit |
|---|---|---|
| **Opérateur de la plateforme** (super administrateur) | Les adresses de `AKILI_PLATFORM_ADMINS` (toi, Joseph) | Directement la **console** : Santé de la plateforme, Organisations, Paquets et prix, Paiements, Registre des crédits, Coûts IA, **Clés API et services**. Il n'a **pas** d'entreprise et ne voit **jamais** l'intérieur d'une entreprise cliente |
| **Entreprise cliente** | Toute autre adresse | L'inscription de l'entreprise, puis : Tickets, Validations, Santé (WhatsApp, Gmail), Paramètres… |

Il te faut donc **deux adresses** : la tienne (opérateur) et une autre pour jouer l'entreprise de démonstration (par
exemple une deuxième adresse Gmail, ou une adresse `ton.nom+demo@gmail.com`, que Gmail livre dans la même boîte).

> Si une adresse d'opérateur arrive sur l'inscription d'une entreprise au lieu de la console : l'adresse n'est pas
> exactement dans `AKILI_PLATFORM_ADMINS` (faute de frappe, espace, `@` manquant), ou l'application n'a pas été
> reconstruite. Corrige `.env`, puis relance la commande de l'étape 4.

---

## 6. Préparer l'entreprise de démonstration

Connecte-toi avec l'adresse **cliente** et suis l'inscription :
1. « Je suis une entreprise », nom fictif, ex. **Kibala Services SARL (fictif)**.
2. Profil, entreprise, identité fiscale : valeurs fictives (ex. NIF `A1234567X`, RCCM `CD/LSH/RCCM/21-B-01234`),
   TVA : « assujetti ».
3. Données : accepte les conditions ; coche aussi **« fournisseur externe »** (indispensable pour que l'IA lise les
   messages).
4. Termine.

Puis **Paramètres › Clients et contrats** : ajoute un client et un contrat dont la prestation est **à la tonne** :

| Champ | Valeur d'exemple |
|---|---|
| Client | Mutanda Transport SARL (fictif), NIF `D4567890Q`, TVA applicable |
| Référence du contrat | `CTR080` |
| Bon de commande | `BC-0080` |
| Devise / délai | USD / 30 jours |
| Prestation 1 | code `TRA-T`, « Transport de minerai », unité `tonne`, prix `4.50` |
| Prestation 2 (facultative) | code `ATT`, « Attente camion », unité `heure`, prix `20.00` |

Les tickets reçus sont rattachés à ce contrat quand le message cite `CTR080` ou `BC-0080`.

**Crédits** : l'entreprise reçoit les crédits de `AKILI_SIGNUP_CREDITS` à l'inscription. Pour en ajouter : connecte-toi
en **opérateur** › Administration › Organisations › « Allouer ».

---

## 7. WhatsApp (QR code)

L'application **lit** les messages reçus sur un numéro WhatsApp et en tire des tickets. Elle **n'envoie jamais rien**.

> ⚠️ Liaison de type « WhatsApp Web » (non officielle) : WhatsApp peut suspendre un numéro qu'il juge abusif. Pour la
> démonstration, utilise **un numéro de test** (une deuxième puce), pas un numéro personnel ou d'entreprise. Tous les
> messages reçus sur ce numéro passent par l'application (les conversations personnelles sont mises de côté sans IA et
> effacées après 7 jours).

1. Connecté avec l'adresse **cliente** : menu **Santé** (ou Paramètres › Connecteurs) › carte WhatsApp ›
   **« Afficher le QR code »**.
2. Sur le téléphone du numéro de test : WhatsApp › **⋮** (Android) ou **Réglages** (iPhone) › **Appareils connectés** ›
   **Connecter un appareil**, puis vise le QR code à l'écran.
3. La carte passe à **« Relié · +243… »** en quelques secondes.
4. Teste : depuis **un autre téléphone**, envoie au numéro de test :

```text
Contrat CTR080 ticket TK101 camion T80 32,5 tonnes job J1 livraison du 28/11/2026
```

5. Ouvre **Tickets** : le ticket TK101 apparaît dans « Prêts à facturer » (quelques secondes ; recharge la page au besoin).

**Boutons de la carte WhatsApp**
- **Nouveau QR code** : le QR code expire s'il n'est pas scanné à temps (environ 1 minute) ; clique pour en avoir un autre.
- **Réinitialiser** : coupe la liaison, efface la session et affiche un nouveau QR code (à utiliser si la liaison se
  bloque ou pour changer de numéro).
- **Déconnecter** : coupe la liaison (le téléphone ne liste plus l'appareil).

**À savoir** : l'ordinateur doit rester **allumé, éveillé et connecté** (désactive la mise en veille pendant la
présentation) ; Docker doit tourner. Si l'ordinateur redémarre, la liaison se rétablit seule au lancement d'Akili.

---

## 8. L'IA : OpenRouter

Sans IA, l'application lit déjà les tickets bien écrits (« ticket TK101 … 32 tonnes »). L'IA comprend en plus les
messages libres (« deux bennes aujourd'hui, la T80 trente tonnes et demie… »).

### 8.1 Créer la clé OpenRouter
1. Va sur <https://openrouter.ai>, crée un compte (« Sign in »).
2. **Credits** : ajoute un petit montant (ex. 5 USD) — quelques centimes suffisent pour des dizaines de messages.
3. **Keys** › **Create Key** : nomme-la « Akili démo », crée-la, **copie-la tout de suite** (`sk-or-v1-…`) : elle n'est
   plus affichée ensuite.
4. **Models** : choisis un modèle et copie son **nom exact**, par exemple `anthropic/claude-3-haiku` (vérifie qu'il
   existe toujours dans la liste ; tout modèle de la forme `fournisseur/modèle` convient).

### 8.2 La régler dans Akili
1. Connecte-toi en **opérateur** › Administration › **Clés API et services** › section **OpenRouter**.
2. Colle la clé dans « Clé API », le nom du modèle dans « Modèle lourd » (le « Modèle léger » peut rester vide),
   **Enregistrer**, puis **Tester** : le message doit dire « Le fournisseur répond ».
3. Connecte-toi en **entreprise** › **Paramètres › Intelligence artificielle** : coche « Activer l'IA »,
   « Fournisseur externe », et « Lire les documents et les messages… », puis **Enregistrer**.
   (Le consentement « fournisseur externe » doit être donné dans Paramètres › Données et consentements, si ce n'est
   pas fait à l'inscription.)
4. Vérifie en opérateur : Administration › **Santé de la plateforme** › OpenRouter compte les appels et les échecs.

Les textes envoyés à OpenRouter sont **pseudonymisés** (noms d'entreprises, NIF, e-mails, téléphones remplacés par des
jetons). Les montants et la TVA sont toujours calculés par l'application, jamais par l'IA.

---

## 9. Gmail

L'application lit les e-mails qui correspondent à un filtre (par exemple ceux rangés sous un libellé « tickets ») et en
tire des tickets. Lecture seule : rien n'est envoyé, déplacé ni marqué comme lu.

### 9.1 Créer l'identifiant Google (une seule fois, par l'opérateur)
1. Va sur <https://console.cloud.google.com> avec ton compte Google.
2. En haut, **Sélectionner un projet › Nouveau projet** : nom `Akili démo` › **Créer**, puis sélectionne ce projet.
3. **Activer l'API Gmail** : menu ☰ › **API et services › Bibliothèque** › cherche **Gmail API** › **Activer**.
   (Fais de même pour **Google Sheets API** si tu veux montrer l'export vers Sheets.)
4. **Écran de consentement** : menu ☰ › **API et services › Écran de consentement OAuth** (ou « Google Auth Platform ›
   Branding ») :
   - Type d'utilisateurs : **Externe** › Créer ;
   - Nom de l'application : `Akili démo` ; adresse d'assistance : ton e-mail ; coordonnées du développeur : ton e-mail ;
   - Enregistrer (inutile d'ajouter des « champs d'application » ici) ;
   - **Utilisateurs test** (rubrique « Audience ») : **ajoute l'adresse Gmail qui sera connectée** par l'entreprise de
     démonstration. Sans cela, Google refuse la connexion (« accès bloqué »).
5. **Créer l'identifiant** : menu ☰ › **API et services › Identifiants** › **Créer des identifiants › ID client OAuth** :
   - Type d'application : **Application Web** ; nom : `Akili local` ;
   - **URI de redirection autorisés › Ajouter un URI** : exactement

```text
http://localhost:8080/api/connectors/google/callback
```

   - **Créer**. Copie l'**ID client** (`….apps.googleusercontent.com`) et le **Code secret du client**.
6. Dans Akili, en **opérateur** › Administration › Clés API et services › **Google** : colle l'ID client et le code
   secret › **Enregistrer** › **Tester** (« Google reconnaît l'ID client et le code secret »).

> Tant que l'application Google est « en test », l'autorisation d'un compte expire au bout de 7 jours : il suffit alors
> de reconnecter Google dans Akili.

### 9.2 Connecter la boîte Gmail de l'entreprise
1. Dans Gmail (le compte ajouté en « Utilisateur test ») : crée un libellé **tickets** (colonne de gauche › « + » à côté
   de « Libellés »).
2. Dans Akili, en **entreprise** › **Paramètres › Connecteurs** › Google : coche au moins **« Lire les e-mails
   (Gmail) »** › **Connecter Google**.
3. Google affiche « Google n'a pas validé cette application » : clique **Continuer** (c'est ton application de test),
   puis autorise l'accès.
4. De retour dans Akili, dans la même carte : **Filtre Gmail** = `label:tickets` › **Activer la lecture**.
5. Teste : envoie-toi un e-mail, par exemple :

```text
Objet : Tickets du jour
Contrat CTR080
Ticket TK201 camion T80 118,4 tonnes job J2

Ticket TK202 camion T83 101 tonnes job J2
```

   Range-le sous le libellé **tickets**, puis dans Akili › Santé › Gmail › **Lire maintenant** (sinon la lecture se
   fait seule toutes les 2 minutes). Les deux tickets arrivent dans **Tickets**.

Seuls les e-mails reçus **après** l'activation sont lus (jamais l'historique de la boîte).

---

## 10. Déroulé conseillé pour la présentation

1. **Opérateur** : la console, Santé de la plateforme (IA OpenRouter active), Clés API et services.
2. **Entreprise** : Santé → WhatsApp relié, Gmail actif.
3. Un collègue envoie 2 ou 3 messages WhatsApp (un bien écrit, un en langage libre si l'IA est active, un sans numéro
   de contrat) et un e-mail.
4. **Tickets** : les prêts sont regroupés par contrat avec le montant estimé ; complète celui qui n'a pas de contrat
   (bouton « Compléter ») ; montre un doublon (renvoyer le même numéro de ticket).
5. Coche les tickets du contrat CTR080 › **Créer la facture (1 crédit)** → la facture brouillon s'ouvre : une ligne par
   prestation, la liste des tickets, TVA calculée, mention « Document non fiscal ».
6. **Valider** la facture, télécharger le PDF.

Prépare tout la veille (WhatsApp relié, Gmail connecté, un ou deux tickets déjà reçus) et garde l'ordinateur branché.

---

## 11. Au quotidien

| Pour… | Commande (dans le dossier `Akili_Harness`) |
|---|---|
| Arrêter Akili | `docker compose -f docker-compose.yml -f docker-compose.local.yml stop` |
| Relancer | `docker compose -f docker-compose.yml -f docker-compose.local.yml up -d` |
| Récupérer la dernière version | `git pull` puis `docker compose -f docker-compose.yml -f docker-compose.local.yml up -d --build` |
| Voir le journal | `docker compose -f docker-compose.yml -f docker-compose.local.yml logs -f app` (Ctrl+C pour sortir) |

> ⚠️ N'ajoute **jamais** `-v` à `down` (`docker compose … down -v`) : cela efface la base de données et les fichiers.

---

## 12. Si quelque chose ne marche pas

| Symptôme | Solution |
|---|---|
| `docker: command not found` ou « Cannot connect to the Docker daemon » | Ouvre Docker Desktop et attends « Engine running » |
| `localhost:8080` ne répond pas | `… ps` : `app` doit être « healthy ». Sinon `… logs app` et lis la dernière erreur. Un autre logiciel utilise peut-être le port 8080 : ferme-le |
| Pas de code de connexion | SMTP pas encore réglé : prends le code dans le journal (étape 5). Sinon vérifie les courriers indésirables |
| « Trop de tentatives » | Attends quelques minutes |
| L'adresse opérateur arrive sur l'inscription d'une entreprise | Adresse mal écrite dans `AKILI_PLATFORM_ADMINS`, ou application pas reconstruite : corrige `.env`, relance l'étape 4 |
| Le QR code n'apparaît pas | Seul un administrateur de l'entreprise le voit. Clique « Réinitialiser ». Vérifie la connexion Internet |
| WhatsApp « Non relié » après un temps | Le téléphone a retiré l'appareil, ou le numéro a été déconnecté : « Afficher le QR code » et scanne à nouveau |
| Google : « Erreur 400 : redirect_uri_mismatch » | L'URI de l'étape 9.1 n'est pas exactement `http://localhost:8080/api/connectors/google/callback` |
| Google : « Accès bloqué » | L'adresse Gmail n'est pas dans les « Utilisateurs test » (étape 9.1, point 4) |
| Gmail : « La lecture des e-mails n'a pas été autorisée » | Reconnecte Google en cochant « Lire les e-mails (Gmail) » |
| Tester OpenRouter échoue | « clé refusée » : recopie la clé ; « nom du modèle… » : recopie le nom exact depuis openrouter.ai/models ; « crédit épuisé » : ajoute du crédit sur OpenRouter |
| Un ticket reste « À compléter » | Il manque le contrat, la quantité, le numéro de ticket ou la prestation : bouton « Compléter » |
| « Crédits épuisés » en créant une facture | Opérateur › Administration › Organisations › Allouer |

Pour le reste : `README.md` (vue d'ensemble), `docs/architecture.md` (fonctionnement), et Joseph.
