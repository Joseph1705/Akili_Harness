Je te recommande de demander à Claude code de construire un module comptable OHADA autonome, intégrable à ton Harness africain, plutôt que de créer immédiatement un agent indépendant.

Pourquoi ? Parce que ton Harness doit pouvoir accueillir plusieurs métiers : comptabilité, conformité, facturation, analyse de données, gestion commerciale, etc.

Le module comptable doit donc fonctionner comme une compétence métier spécialisée, accessible depuis l’agent principal. Si ton architecture possède déjà un système de Skills, Codex devra l’utiliser. Sinon, il devra construire un agent spécialisé compatible avec l’architecture existante.

Voici le prompt de développement.

MISSION CODEX — CONSTRUCTION DU MODULE COMPTABLE INTELLIGENT OHADA (RDC)

1. TON RÔLE

Tu es un architecte logiciel senior spécialisé dans les systèmes agentiques, les ERP, les logiciels comptables et les architectures Harness.

Ta mission est de concevoir et d’intégrer dans notre Harness africain un Moteur Comptable Intelligent conforme au SYSCOHADA révisé et adapté à la réglementation de la République démocratique du Congo (RDC).

Tu dois d’abord analyser le code source et l’architecture existante avant toute modification.

Ne reconstruis pas le Harness. Ne crée pas une deuxième architecture parallèle. Travaille avec les composants, les outils, les connecteurs, les systèmes de mémoire et les mécanismes d’exécution déjà disponibles.

2. OBJECTIF DU MODULE

Construire un assistant comptable capable de prendre en charge une grande partie de la production comptable d’un cabinet d’expertise comptable.

Le système doit pouvoir :

* Lire les factures, reçus, notes de frais et relevés bancaires.
* Extraire automatiquement les données comptables.
* Reconnaître la nature de chaque opération.
* Affecter les comptes du plan comptable OHADA.
* Classer les opérations dans les journaux auxiliaires.
* Proposer les écritures comptables.
* Détecter les erreurs et incohérences.
* Produire les journaux, le Grand Livre et la Balance Générale.
* Préparer les données nécessaires aux déclarations fiscales.
* Fournir un espace d’analyse financière et de contrôle à l’utilisateur.

L’expert-comptable conserve le pouvoir de validation.

3. ARCHITECTURE À PRIVILÉGIER

Avant de coder :

1. Inspecte le système de Skills existant.
2. Inspecte le système d’agents et leurs outils.
3. Identifie le moteur LLM utilisé et les possibilités de routage.
4. Identifie les bases de données et systèmes de stockage disponibles.
5. Identifie les mécanismes d’authentification et de permissions.
6. Identifie les composants de l’interface utilisateur et du tableau de bord analytique.

Ensuite, prends une décision :

Option A — Skill spécialisé (préféré)

Si le Harness dispose d’une architecture de Skills, construis un Skill comptable OHADA avec :

* Instructions métier.
* Base de connaissances comptables.
* Outils d’extraction documentaire.
* Outils de classification.
* Moteur de génération des écritures.
* Outils de contrôle et de validation.
* Interfaces avec les autres modules.

Option B — Agent comptable spécialisé

Si le système de Skills est insuffisant, construis un agent comptable autonome, mais connecté au Harness principal.

Il doit disposer de ses propres instructions, outils, règles métier et mémoire de travail, sans dupliquer les services communs du Harness.

Dans les deux cas, le module doit être appelable depuis le chat principal.

4. MOTEUR COMPTABLE

A. Extraction documentaire

Le moteur doit accepter :

* PDF.
* Images JPG et PNG.
* Documents scannés.
* Factures électroniques.
* Reçus manuscrits.
* Fichiers Excel.
* CSV.
* Relevés bancaires.
* Texte brut.

Extraire les informations suivantes :

* Nom de l’entreprise.
* Numéro RCCM si disponible.
* Numéro d’identification fiscale.
* Nom du fournisseur ou du client.
* Date du document.
* Numéro de facture.
* Description de l’opération.
* Montant HT.
* TVA.
* Montant TTC.
* Devise.
* Moyen de paiement.
* Conditions de règlement.

Utiliser l’OCR lorsque nécessaire.

Ne jamais inventer une information absente.

B. Classification comptable

Créer cinq journaux auxiliaires :

Code	Journal	Opérations
CA	Caisse	Espèces reçues et payées
AC	Achats	Factures fournisseurs
VE	Ventes	Factures clients
BQ	Banque	Virements, chèques et frais bancaires
OD	Opérations diverses	Paie, amortissements et régularisations

Chaque opération doit recevoir :

* Un journal.
* Un compte débité.
* Un compte crédité.
* Un libellé.
* Une date.
* Un montant.
* Une pièce justificative associée.

C. Plan comptable OHADA

Implémenter le Plan Comptable Général OHADA révisé.

Prévoir les classes suivantes :

* Classe 1 : Ressources durables.
* Classe 2 : Immobilisations.
* Classe 3 : Stocks.
* Classe 4 : Tiers.
* Classe 5 : Trésorerie.
* Classe 6 : Charges.
* Classe 7 : Produits.
* Classe 8 : Autres charges et produits.

Le plan comptable doit être stocké dans une base de données structurée.

Ne pas coder les comptes directement dans les instructions du LLM.

Prévoir :

* Recherche de comptes.
* Classification automatique.
* Justification de l’imputation.
* Gestion des sous-comptes.
* Possibilité de personnalisation par cabinet.
* Historique des modifications.

Les numéros et intitulés doivent être vérifiés sur le référentiel officiel avant intégration.

D. Fiscalité congolaise

Créer un moteur fiscal configurable pour la RDC.

Paramètres initiaux :

* TVA de référence : 16 %.
* Administration fiscale : DGI.
* Devise comptable : CDF.
* Devises de transaction possibles : USD et autres devises.

Le moteur doit distinguer :

* Opérations taxables.
* Opérations exonérées.
* Opérations hors champ.
* TVA collectée.
* TVA déductible.
* TVA non récupérable.
* TVA à régulariser.

La TVA de 16 % ne doit pas être appliquée aveuglément à toutes les opérations.

Vérifier les conditions légales, les justificatifs, la nature de l’opération et les règles fiscales applicables.

Le système doit permettre de configurer les taux, seuils, régimes et règles fiscales selon leur date d’entrée en vigueur.

Ne jamais présenter une règle fiscale non vérifiée comme une certitude.

5. MOTEUR DE GÉNÉRATION DES ÉCRITURES

Chaque écriture doit respecter le principe de la partie double.

Format :

Date	Journal	Compte	Libellé	Débit	Crédit

Exemple :

Achat de fournitures de bureau pour 116 USD TTC, TVA de 16 % applicable et récupérable, payé en espèces.

Compte	Libellé	Débit USD	Crédit USD
605	Fournitures de bureau	100	
445	TVA récupérable	16	
571	Caisse		116
	Total	116	116

Cet exemple est illustratif : vérifier le sous-compte applicable et les conditions de déductibilité.

Règles impératives

* Débit = Crédit.
* Une écriture ne peut pas être validée si elle est déséquilibrée.
* Une écriture incomplète doit rester en attente.
* Utiliser un compte d’attente approprié lorsque l’imputation est impossible.
* Conserver le lien vers la pièce justificative.
* Interdire les modifications silencieuses des écritures validées.

6. SYSTÈME DE CONFIANCE ET DE CONTRÔLE

Chaque document doit recevoir un score de confiance de 0 à 100 %.

Exemple :

Score	Interprétation	Action
90–100 %	Informations très claires	Proposition de validation
70–89 %	Quelques incertitudes	Vérification ciblée
40–69 %	Informations incomplètes	Intervention humaine
0–39 %	Document inexploitable	Mise en attente

Le score doit être calculé à partir de critères mesurables :

* Qualité de lecture.
* Présence de la date.
* Présence des montants.
* Cohérence HT/TVA/TTC.
* Identification des parties.
* Cohérence de l’imputation.

Le score de confiance ne constitue pas une preuve de conformité fiscale.

7. LIVRES COMPTABLES

Construire un moteur capable de générer :

A. Journaux comptables

* Journal de caisse.
* Journal des achats.
* Journal des ventes.
* Journal de banque.
* Journal des opérations diverses.

B. Grand Livre

Classement par compte avec :

* Solde initial.
* Mouvements débiteurs.
* Mouvements créditeurs.
* Solde final.
* Détail des opérations.
* Références des pièces.

C. Balance Générale

Compte	Intitulé	Débit	Crédit	Solde débiteur	Solde créditeur

Contrôles automatiques :

* Équilibre général.
* Comptes sans mouvement.
* Soldes anormaux.
* Écritures non validées.
* Comptes d’attente non soldés.

Prévoir l’export Excel, CSV et PDF.

8. TABLEAU DE BORD ANALYTIQUE

Le module doit disposer d’une interface analytique accessible dans le Harness.

Créer les indicateurs suivants :

Vue financière

* Chiffre d’affaires.
* Charges.
* Résultat.
* Trésorerie.
* Créances clients.
* Dettes fournisseurs.
* TVA collectée et déductible.

Vue de production comptable

* Documents reçus.
* Documents traités.
* Écritures proposées.
* Écritures validées.
* Écritures en attente.
* Documents présentant des anomalies.

Vue de contrôle

* Écarts comptables.
* Comptes d’attente.
* Factures potentiellement dupliquées.
* Anomalies fiscales.
* Opérations sans justificatifs.

Tous les indicateurs doivent être calculés à partir des données réelles de la base de données, jamais inventés par le LLM.

9. WORKFLOW UTILISATEUR

Le workflow doit être le suivant :

1. Le cabinet crée un dossier client.
2. Le dossier contient les informations de l’entreprise et son référentiel comptable.
3. L’utilisateur importe un lot de documents.
4. Le moteur extrait les informations.
5. Le moteur classe les documents.
6. Le moteur propose les écritures.
7. Les contrôles automatiques sont exécutés.
8. L’expert-comptable examine les propositions.
9. Il valide, modifie ou rejette les écritures.
10. Les écritures validées alimentent les livres comptables.
11. Le tableau de bord est actualisé.

Prévoir également un traitement par lots pour éviter de traiter les documents un par un.

10. MÉMOIRE ET APPRENTISSAGE

Le système doit conserver :

* Les préférences comptables du cabinet.
* Les règles d’imputation personnalisées.
* Les corrections effectuées par les experts.
* Les fournisseurs habituels.
* Les clients habituels.
* Les historiques de traitement.

Les corrections humaines peuvent alimenter les futures suggestions.

Attention : une correction ne doit jamais modifier automatiquement une règle comptable officielle ou fiscale.

11. SÉCURITÉ ET GOUVERNANCE

La comptabilité contient des données financières confidentielles.

Implémenter :

* Isolation des données par cabinet et entreprise.
* Permissions par rôle.
* Journal d’audit.
* Historique des écritures.
* Traçabilité des validations.
* Protection des pièces justificatives.
* Sauvegardes.
* Contrôle des accès aux documents.

Rôles initiaux :

* Administrateur.
* Expert-comptable.
* Collaborateur comptable.
* Client.

Aucune écriture ne doit être comptabilisée définitivement sans autorisation humaine.

12. ARCHITECTURE TECHNIQUE

Réutiliser les technologies déjà présentes dans le Harness.

Séparer les responsabilités :

1. Document Intelligence : OCR et extraction.
2. Accounting Knowledge Base : référentiel OHADA.
3. Classification Engine : routage et imputation.
4. Tax Engine : règles fiscales RDC.
5. Double-Entry Engine : génération et contrôle des écritures.
6. Ledger Engine : journaux, Grand Livre et Balance.
7. Analytics Engine : indicateurs financiers.
8. Approval Engine : validation humaine.
9. Audit Engine : traçabilité.

Le LLM doit interpréter, expliquer et proposer.

Les calculs comptables, les contrôles de partie double et les agrégations doivent être réalisés par du code déterministe.

13. TESTS OBLIGATOIRES

Créer une suite de tests comprenant au minimum :

* Facture fournisseur avec TVA.
* Facture fournisseur exonérée.
* Facture client avec TVA.
* Vente en espèces.
* Vente à crédit.
* Achat payé par banque.
* Frais bancaires.
* Relevé bancaire.
* Facture sans date.
* Facture sans montant.
* Document illisible.
* Facture en USD avec comptabilité en CDF.
* Facture potentiellement dupliquée.
* Écriture déséquilibrée.
* Correction humaine.
* Annulation et contrepassation.
* Génération d’une balance générale.

Tester également :

* Les arrondis.
* Les conversions de devises.
* Les périodes comptables.
* Les droits d’accès.
* L’isolation des entreprises.
* La traçabilité des modifications.

Aucun test ne doit dépendre d’une réponse aléatoire du LLM pour vérifier un calcul comptable.

14. LIVRABLES ATTENDUS

À la fin du développement, fournir :

1. Le Skill comptable OHADA ou l’agent spécialisé selon l’architecture retenue.
2. Les instructions système du module.
3. Le référentiel comptable structuré.
4. Le moteur de classification.
5. Le moteur fiscal RDC configurable.
6. Le moteur de génération des écritures.
7. Le moteur de génération des livres.
8. Les interfaces utilisateur.
9. Le tableau de bord analytique.
10. La suite de tests.
11. La documentation technique.
12. Un guide d’utilisation pour les cabinets comptables.

Créer également :

* ACCOUNTING_MODULE.md
* OHADA_KNOWLEDGE_BASE.md
* TAX_RULES_DRC.md
* ACCOUNTING_TESTS.md
* HANDOFF_ACCOUNTING.md

15. MÉTHODE D’EXÉCUTION

Ne commence pas par écrire du code immédiatement.

Phase 1 : Audit de l’architecture existante.

Phase 2 : Présentation du plan d’intégration et des dépendances.

Phase 3 : Identification des composants réutilisables et des éléments à développer.

Phase 4 : Développement du noyau comptable.

Phase 5 : Intégration dans le Harness.

Phase 6 : Construction du tableau de bord.

Phase 7 : Tests et corrections.

Phase 8 : Documentation et livraison.

Ne supprime aucun composant existant sans justification.

Ne remplace pas une fonctionnalité déjà opérationnelle par une nouvelle implémentation inutile.

Si une dépendance payante est nécessaire, proposer d’abord une alternative économique ou open source.

Ne prétends jamais qu’une fonctionnalité est terminée si elle n’a pas été implémentée et testée.

16. CRITÈRE FINAL DE RÉUSSITE

Le résultat doit permettre à un cabinet comptable en RDC de déposer 100 factures dans le Harness et d’obtenir :

* 100 documents analysés ou explicitement signalés comme non exploitables.
* Une classification par journal.
* Des propositions d’écritures comptables.
* Des scores de confiance.
* Des anomalies clairement identifiées.
* Une balance provisoire.
* Un Grand Livre provisoire.
* Un tableau de bord analytique.

Les écritures doivent rester en attente de validation humaine.

OBJECTIF FINAL : construire un véritable moteur de production comptable agentique, et non un simple chatbot qui connaît les numéros de comptes OHADA.

Mon conseil stratégique

Il y a une distinction importante à respecter :

Élément	Fonction
LLM	Comprend les documents et raisonne
Skill comptable	Connaît les règles métier
Moteur comptable	Effectue les calculs et écritures
Base OHADA	Stocke les référentiels
Harness	Orchestre les outils et agents
Dashboard	Permet au cabinet de contrôler les résultats

Le point le plus important : ne laisse jamais le LLM être seul responsable de la comptabilité. Le LLM propose, le moteur vérifie, l’expert valide.

C’est cette séparation qui peut transformer ton Harness en véritable infrastructure de services professionnels pour les entreprises africaines.