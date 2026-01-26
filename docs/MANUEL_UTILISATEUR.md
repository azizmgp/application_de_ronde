# 📘 MANUEL UTILISATEUR
## Application de Gestion des Rondes

**Version :** 1.0.0  
**Date :** Janvier 2025

---

## 📋 TABLE DES MATIÈRES

1. [Introduction](#1-introduction)
2. [Première connexion](#2-première-connexion)
3. [Page d'accueil](#3-page-daccueil)
4. [Créer et exécuter une ronde](#4-créer-et-exécuter-une-ronde)
5. [Consulter l'historique](#5-consulter-lhistorique)
6. [Consulter les rapports](#6-consulter-les-rapports)
7. [Paramètres et synchronisation](#7-paramètres-et-synchronisation)
8. [Fonctionnalités administrateur](#8-fonctionnalités-administrateur)
9. [FAQ et dépannage](#9-faq-et-dépannage)

---

## 1. INTRODUCTION

### 1.1 Présentation de l'application

L'**Application de Gestion des Rondes** est une solution de digitalisation complète pour la réalisation, le suivi et la traçabilité des rondes de surveillance, de maintenance et de pré-démarrage.

**Fonctionnalités principales :**
- ✅ Création et exécution de rondes guidées
- ✅ Saisie de vérifications avec photos et mesures
- ✅ Génération automatique de rapports PDF
- ✅ Historique complet des rondes effectuées
- ✅ Mode offline pour fonctionnement sans connexion
- ✅ Synchronisation automatique des données

### 1.2 Prérequis

- **Système d'exploitation :** Windows 10 ou supérieur
- **Connexion réseau :** Requise pour le mode online (optionnelle pour le mode offline)
- **Compte utilisateur :** Fourni par l'administrateur

---

## 2. PREMIÈRE CONNEXION

### 2.1 Lancement de l'application

1. Double-cliquez sur l'icône **RondesApp** sur votre bureau
2. La fenêtre de connexion s'affiche

### 2.2 Choix du mode de fonctionnement

L'application propose deux modes de fonctionnement :

#### 🔵 **Mode Online** (par défaut)
- Connexion au serveur avec authentification
- Données synchronisées en temps réel
- Accès à toutes les fonctionnalités
- Génération et envoi automatique des rapports par email

#### 🟠 **Mode Offline**
- Fonctionnement sans connexion internet
- Données stockées localement sur votre ordinateur
- Synchronisation manuelle possible
- Idéal pour les zones sans réseau

**Emplacement des données offline :**
- **Base de données SQLite :** `[Dossier de l'application]/data/rondes_offline.db`
  - Contient toutes les rondes, vérifications, mesures et métadonnées
- **Fichiers (photos, PDFs) :** `[Dossier de l'application]/data/storage_offline/`
  - Petits fichiers (< 5MB) : stockés directement dans la base SQLite
  - Gros fichiers (> 5MB) : stockés dans le dossier `storage_offline/`
  
> 💡 **Note :** Le dossier de l'application est généralement situé dans le même répertoire que l'exécutable RondesApp.exe

**Pour basculer entre les modes :**
1. Utilisez le **toggle** (interrupteur) en haut du formulaire de connexion
2. Le formulaire s'adapte automatiquement

### 2.3 Connexion en mode Online

1. Assurez-vous que le **Mode Online** est sélectionné (toggle à gauche)
2. Saisissez votre **adresse email** (ex: `prenom.nom@entreprise.com`)
3. Saisissez votre **mot de passe**
4. (Optionnel) Cochez "Se souvenir de moi" pour rester connecté
5. Cliquez sur **"Se connecter"**

**En cas d'oubli de mot de passe :** Contactez votre administrateur.

### 2.4 Connexion en mode Offline

1. Basculez le toggle vers **Mode Offline**
2. Saisissez uniquement votre **adresse email**
3. Cliquez sur **"Continuer en mode Offline"**

> ⚠️ **Important :** En mode offline, aucun mot de passe n'est requis. Vos données seront synchronisées lorsque vous repasserez en mode online.

---

## 3. PAGE D'ACCUEIL

Après connexion, vous accédez à la **page d'accueil** qui présente toutes les fonctionnalités disponibles.

### 3.1 Barre de navigation

En haut de l'écran, une barre verte affiche :
- Votre **nom et prénom**
- Votre **rôle** (Opérateur / Administrateur)
- Le bouton **"Déconnexion"**

### 3.2 Menu principal

Le menu principal propose plusieurs cartes cliquables :

#### 🟢 **Nouvelle Ronde**
Démarrer une nouvelle ronde de vérification

#### 📜 **Historique**
Consulter l'historique des rondes effectuées

#### 📄 **Rapports**
Consulter tous les rapports des rondes terminées

#### ⚙️ **Types de ronde** (Administrateur uniquement)
Créer et gérer les différents types de rondes

#### 👥 **Utilisateurs** (Administrateur uniquement)
Gérer les comptes utilisateurs

#### 📧 **Gestion de l'envoi des rapports** (Administrateur uniquement)
Configuration et envoi automatique des rapports par email

#### 📊 **Monitoring Système** (Administrateur uniquement)
Surveiller les performances et la santé de l'application

---

## 4. CRÉER ET EXÉCUTER UNE RONDE

### 4.1 Démarrer une nouvelle ronde

1. Depuis la page d'accueil, cliquez sur **"Nouvelle Ronde"**
2. Sélectionnez le **type de ronde** souhaité dans la liste
3. (Optionnel) Modifiez le **site** si nécessaire
4. Cliquez sur **"Démarrer la ronde"**

> 💡 **Astuce :** Les types de rondes disponibles dépendent de votre profil utilisateur et du mode (online/offline).

### 4.2 Navigation dans une ronde

Une fois la ronde démarrée, vous accédez à l'interface d'exécution :

#### **Barre de progression**
En haut de l'écran, une barre indique :
- Le **numéro de l'étape** en cours
- Le **nombre total d'étapes**
- Le **pourcentage de progression**

#### **Navigation entre les étapes**
- **Bouton "Précédent"** : Retour à l'étape précédente
- **Bouton "Suivant"** : Passage à l'étape suivante
- **Barre latérale** : Liste des étapes (cliquable pour navigation directe)

### 4.3 Répondre aux vérifications

Pour chaque étape, vous devez répondre aux questions/vérifications :

#### **Types de questions :**

**✅ Oui/Non**
- Cliquez sur **"Oui"** ou **"Non"** selon la vérification

**📏 Mesure**
- Saisissez la **valeur numérique**
- L'unité est indiquée (ex: °C, bar, etc.)
- Des seuils peuvent être affichés (normal/anormal)

**📸 Photo**
- Cliquez sur **"Prendre une photo"** ou **"Choisir un fichier"**
- La photo s'affiche immédiatement
- Vous pouvez ajouter plusieurs photos

**📝 Texte libre**
- Saisissez vos **observations** dans le champ texte

**🔘 Choix multiple**
- Sélectionnez une option parmi les choix proposés

#### **Observation générale**
- Pour chaque vérification, vous pouvez ajouter une **observation générale**
- Cette observation apparaîtra dans le rapport final
- Cliquez sur l'icône 📝 pour ouvrir le champ d'observation

#### **Sauter une vérification**
- Si une vérification ne peut pas être effectuée, cliquez sur **"Skip"**
- ⚠️ **Important :** Vous devez obligatoirement fournir une **observation générale** pour justifier le saut

### 4.4 Sauvegarde automatique

L'application sauvegarde automatiquement vos réponses :
- ✅ Après chaque réponse
- ✅ Lors du passage à l'étape suivante
- ✅ Toutes les 30 secondes

> 💡 **Astuce :** Vous pouvez quitter la ronde à tout moment. Elle sera sauvegardée et vous pourrez la reprendre plus tard depuis l'historique.

### 4.5 Terminer une ronde

1. Complétez toutes les étapes de la ronde
2. Cliquez sur **"Terminer la ronde"**
3. (Optionnel) Ajoutez un **commentaire final**
4. Confirmez la finalisation

**Après finalisation :**
- ✅ Un **rapport PDF** est automatiquement généré
- ✅ En mode online, le rapport est envoyé par email aux destinataires configurés
- ✅ La ronde apparaît dans l'historique avec le statut "Terminée"

---

## 5. CONSULTER L'HISTORIQUE

### 5.1 Accéder à l'historique

1. Depuis la page d'accueil, cliquez sur **"Historique"**
2. La liste de toutes vos rondes s'affiche

### 5.2 Filtres et recherche

L'historique propose plusieurs filtres :

- **Statut :** Toutes / En cours / Terminées
- **Type de ronde :** Filtrer par type
- **Date :** Filtrer par période
- **Recherche :** Rechercher par ID de ronde

### 5.3 Actions disponibles

Pour chaque ronde de l'historique :

#### **🔄 Reprendre une ronde en cours**
1. Cliquez sur **"Reprendre"** sur une ronde "En cours"
2. Vous revenez exactement où vous vous étiez arrêté
3. Toutes vos réponses précédentes sont conservées

#### **👁️ Voir la synthèse**
1. Cliquez sur **"Voir la synthèse"** pour une ronde terminée
2. Le rapport PDF s'ouvre dans votre lecteur PDF

#### **🗑️ Supprimer une ronde**
1. Cliquez sur **"Supprimer"**
2. Confirmez la suppression
3. La ronde est déplacée dans la corbeille

> ⚠️ **Attention :** La suppression est définitive après vidage de la corbeille.

### 5.4 Mode Offline - Historique

En mode offline :
- Vous voyez uniquement les rondes créées en mode offline
- Les rondes créées en mode online ne sont pas visibles (elles sont sur le serveur)
- Après synchronisation, les rondes synchronisées apparaissent dans l'historique online

---

## 6. CONSULTER LES RAPPORTS

### 6.1 Accéder aux rapports

1. Depuis la page d'accueil, cliquez sur **"Rapports"**
2. La liste de tous les rapports disponibles s'affiche

### 6.2 Contenu d'un rapport

Chaque rapport PDF contient :

- ✅ **Informations générales** : ID ronde, date, opérateur, type de ronde
- ✅ **Résumé des vérifications** : Tableau récapitulatif
- ✅ **Détails par étape** : Toutes les réponses et observations
- ✅ **Photos** : Toutes les photos prises pendant la ronde
- ✅ **Mesures** : Valeurs enregistrées avec unités
- ✅ **Commentaires** : Observations générales

### 6.3 Ouvrir un rapport

1. Cliquez sur **"Voir le rapport"** pour une ronde terminée
2. Le PDF s'ouvre dans votre lecteur PDF par défaut
3. Vous pouvez l'imprimer ou l'enregistrer

### 6.4 Mode Offline - Rapports

En mode offline :
- Vous voyez les rapports créés en mode offline
- Vous voyez aussi les rapports préchargés depuis le mode online (si vous avez fait un préchargement)
- Les rapports sont stockés localement et accessibles même sans connexion

---

## 7. PARAMÈTRES ET SYNCHRONISATION

### 7.1 Accéder aux paramètres

1. Depuis la page d'accueil, cliquez sur **"Paramètres"** (si disponible)
2. Ou utilisez le menu de navigation

### 7.2 Section Synchronisation

La section **"Synchronisation"** permet de gérer les données entre les modes online et offline.

#### **En mode Online :**

**Préchargement des données :**
1. Cliquez sur **"Précharger les données pour mode offline"**
2. L'application télécharge :
   - Les types de rondes disponibles
   - Vos rapports précédents
   - Les images et logos nécessaires
3. Une barre de progression indique l'avancement
4. Un message de confirmation s'affiche à la fin

> 💡 **Astuce :** Faites un préchargement avant de passer en mode offline pour avoir accès à tous vos types de rondes et rapports.

#### **En mode Offline :**

**Synchronisation vers Online :**
1. Cliquez sur **"Synchroniser vers Online"**
2. L'application envoie toutes les données créées en offline vers le serveur :
   - Rondes créées
   - Vérifications effectuées
   - Photos prises
   - Rapports générés
3. Une barre de progression indique l'avancement
4. Un résumé s'affiche à la fin (nombre de rondes, mesures, fichiers synchronisés)

**Statut de synchronisation :**
- **Données en attente :** Nombre d'éléments à synchroniser
- **Détails :** Répartition par type (rondes, mesures, fichiers, rapports)

> ⚠️ **Important :** Assurez-vous d'être connecté au serveur avant de synchroniser.

### 7.3 Autres paramètres

- **Langue :** Français / English
- **Thème :** Clair / Sombre
- **Notifications :** Activer/désactiver

---

## 8. FONCTIONNALITÉS ADMINISTRATEUR

> ⚠️ **Cette section est réservée aux administrateurs.**

### 8.1 Gestion des types de rondes

**Créer un nouveau type de ronde :**
1. Cliquez sur **"Types de ronde"** depuis la page d'accueil
2. Cliquez sur **"Nouveau type de ronde"**
3. Importez un fichier Excel de configuration (suivant le template fourni)
4. Configurez les paramètres (nom, description, logo, etc.)
5. Validez la création

**Modifier un type de ronde :**
1. Sélectionnez le type dans la liste
2. Cliquez sur **"Modifier"**
3. Apportez les modifications nécessaires
4. Sauvegardez

**Désactiver/Activer un type :**
- Utilisez le toggle pour activer/désactiver un type
- Les types désactivés ne sont plus disponibles pour les nouvelles rondes

### 8.2 Gestion des utilisateurs

**Créer un utilisateur :**
1. Cliquez sur **"Utilisateurs"** depuis la page d'accueil
2. Cliquez sur **"Nouvel utilisateur"**
3. Remplissez le formulaire :
   - Nom, prénom
   - Email
   - Mot de passe
   - Rôle (Opérateur / Administrateur)
4. Validez la création

**Modifier un utilisateur :**
1. Sélectionnez l'utilisateur dans la liste
2. Cliquez sur **"Modifier"**
3. Apportez les modifications
4. Sauvegardez

**Réinitialiser un mot de passe :**
1. Sélectionnez l'utilisateur
2. Cliquez sur **"Réinitialiser le mot de passe"**
3. Un nouveau mot de passe temporaire est généré

### 8.3 Gestion de l'envoi des rapports

**Configurer les destinataires :**
1. Cliquez sur **"Gestion de l'envoi des rapports"**
2. Ajoutez les adresses email des destinataires
3. Configurez les règles d'envoi (automatique, par type de ronde, etc.)
4. Testez l'envoi

**Configuration SMTP :**
- Serveur SMTP
- Port
- Authentification
- Chiffrement

### 8.4 Monitoring système

**Accéder au monitoring :**
1. Cliquez sur **"Monitoring Système"** depuis la page d'accueil
2. Un tableau de bord s'affiche avec :
   - État des services (PostgreSQL, MinIO)
   - Métriques système (CPU, mémoire, disque)
   - Logs d'application
   - Statistiques d'utilisation

---

## 9. FAQ ET DÉPANNAGE

### 9.1 Problèmes de connexion

**Je ne peux pas me connecter en mode online :**
- ✅ Vérifiez votre connexion internet
- ✅ Vérifiez que le serveur est accessible
- ✅ Vérifiez vos identifiants (email et mot de passe)
- ✅ Contactez l'administrateur si le problème persiste

**Le mode offline ne fonctionne pas :**
- ✅ Vérifiez que vous avez bien basculé le toggle vers "Mode Offline"
- ✅ Vérifiez que vous avez saisi votre email
- ✅ Redémarrez l'application si nécessaire

### 9.2 Problèmes avec les rondes

**Je ne vois pas mes types de rondes en mode offline :**
- ✅ Faites un préchargement depuis le mode online (section Paramètres)
- ✅ Vérifiez que vous êtes connecté au serveur lors du préchargement

**Je ne peux pas reprendre une ronde :**
- ✅ Vérifiez que la ronde est bien "En cours" dans l'historique
- ✅ Les rondes terminées ne peuvent pas être reprises
- ✅ En mode offline, vérifiez que la ronde a été créée en mode offline

**Mes photos ne s'affichent pas :**
- ✅ Vérifiez que vous avez bien autorisé l'accès à la caméra
- ✅ Vérifiez l'espace disque disponible
- ✅ Redémarrez l'application si nécessaire

### 9.3 Problèmes de synchronisation

**La synchronisation échoue :**
- ✅ Vérifiez votre connexion internet
- ✅ Vérifiez que le serveur est accessible
- ✅ Vérifiez que votre email correspond à un compte utilisateur en ligne
- ✅ Réessayez la synchronisation

**Mes données ne sont pas synchronisées :**
- ✅ Vérifiez le statut de synchronisation dans les Paramètres
- ✅ Relancez la synchronisation manuellement
- ✅ Contactez l'administrateur si le problème persiste

### 9.4 Problèmes avec les rapports

**Le rapport ne s'ouvre pas :**
- ✅ Vérifiez que vous avez un lecteur PDF installé
- ✅ Vérifiez que le fichier n'est pas corrompu
- ✅ Essayez de télécharger le rapport depuis l'historique

**Le rapport n'a pas été envoyé par email :**
- ✅ Vérifiez la configuration email dans les Paramètres (admin)
- ✅ Vérifiez que les destinataires sont correctement configurés
- ✅ Vérifiez les logs d'application pour les erreurs

### 9.5 Problèmes généraux

**L'application est lente :**
- ✅ Vérifiez votre connexion internet (mode online)
- ✅ Vérifiez l'espace disque disponible
- ✅ Fermez les autres applications
- ✅ Redémarrez l'application

**L'application se ferme inopinément :**
- ✅ Vérifiez les logs d'erreur
- ✅ Contactez le support technique
- ✅ Réinstallez l'application si nécessaire

---

## 📞 SUPPORT ET CONTACT

Pour toute question ou problème :

1. **Consultez ce manuel** en premier
2. **Contactez votre administrateur** pour les problèmes d'accès ou de configuration
3. **Contactez le support technique** pour les problèmes techniques

---

## 📝 NOTES IMPORTANTES

### Mode Offline
- Les données créées en mode offline sont stockées localement sur votre ordinateur
- **Emplacement exact :**
  - Base de données SQLite : `[Dossier application]/data/rondes_offline.db`
  - Fichiers (photos, PDFs) : `[Dossier application]/data/storage_offline/`
- Pensez à synchroniser régulièrement pour ne pas perdre de données
- Les rondes créées en mode offline ont un ID avec le suffixe "-O" (ex: A-0001-O)
- ⚠️ **Important :** Ne supprimez pas le dossier `data/` de l'application, cela effacerait toutes vos données offline

### Sauvegarde
- L'application sauvegarde automatiquement vos données
- **En mode offline :** Les données sont stockées localement sur votre ordinateur :
  - Base de données : `[Dossier application]/data/rondes_offline.db`
  - Fichiers : `[Dossier application]/data/storage_offline/`
- **En mode online :** Les données sont synchronisées avec le serveur (PostgreSQL + MinIO)

### Sécurité
- Ne partagez jamais vos identifiants
- Déconnectez-vous si vous quittez votre poste
- En mode offline, vos données restent sur votre machine

---

**Version du manuel :** 1.0.0  
**Dernière mise à jour :** Janvier 2025

---

*Ce manuel est fourni à titre informatif. L'application peut évoluer et certaines fonctionnalités peuvent différer légèrement.*

