# 📚 DOCUMENTATION COMPLÈTE - APPLICATION DE GESTION DES RONDES

**Version :** 2.0  
**Date :** Septembre 2024  
**Auteur :** Équipe Développement  
**Statut :** Version de Livraison Finale

---

*[Cette documentation complète fait suite au fichier précédent avec les parties VI et Annexes]*

# PARTIE VI - RÉFÉRENCE TECHNIQUE

## 19. Maintenance et Monitoring

### 19.1 Surveillance du Système

#### **Tableau de Bord de Santé du Système**
```
🩺 MONITORING SYSTÈME EN TEMPS RÉEL

État des Services :
├── 🟢 PostgreSQL - Opérationnel (99.9% uptime)
├── 🟢 MinIO - Opérationnel (856 GB utilisés / 2 TB)
├── 🟢 Application - 24 utilisateurs connectés
└── 🟡 Email SMTP - Ralentissements détectés

Performances :
├── ⚡ Temps de réponse moyen : 1.2s
├── 💾 Utilisation mémoire : 65%
├── 🔄 Requêtes/minute : 450
└── 📊 Taux d'erreur : 0.1%
```

#### **Alertes et Notifications Système**
- **Alertes critiques** : Arrêt de service, corruption de données
- **Alertes importantes** : Performance dégradée, espace disque faible
- **Alertes d'information** : Maintenance programmée, mises à jour

### 19.2 Procédures de Maintenance

#### **Maintenance Préventive Mensuelle**
1. **Vérification intégrité base de données**
2. **Nettoyage des fichiers temporaires**
3. **Optimisation des index PostgreSQL**
4. **Vérification espace disque MinIO**
5. **Test des sauvegardes automatiques**
6. **Mise à jour sécurité système**

#### **Maintenance Corrective**
- **Procédures de récupération** en cas de panne
- **Plans de continuité** d'activité
- **Contacts support** et escalade

## 20. Structure des Fichiers de Configuration

### 20.1 Fichier Excel de Type de Ronde

#### **Structure Obligatoire**
```
📊 STRUCTURE FICHIER EXCEL TYPE DE RONDE

Feuille "Configuration" :
├── plan_general : Nom du fichier image plan général
├── titre_ronde : Nom affiché du type de ronde
├── description : Description détaillée
├── duree_estimee : Temps estimé en minutes
├── site_default : Site par défaut
└── logo : Fichier logo (optionnel)

Feuille "Etapes" :
├── numero : Numéro d'ordre de l'étape
├── titre : Nom de l'étape
├── image : Fichier image de référence
├── questions : Questions séparées par ";"
├── niveaux : Types de réponses séparés par ";"
└── vue3d : Images 3D optionnelles
```

#### **Types de Questions Supportés**
- **Oui/Non** : Vérifications conformité
- **Mesure** : Valeurs numériques avec seuils
- **Choix multiple** : Sélection parmi options prédéfinies
- **Date** : Saisie de dates avec alertes d'échéance
- **Photo** : Prise de photo obligatoire ou optionnelle
- **Texte libre** : Observations et commentaires

### 20.2 Fichiers de Configuration Application

#### **config.json - Configuration Principale**
- **Modes de fonctionnement** : local, central
- **Paramètres base de données** : host, port, credentials
- **Configuration MinIO** : endpoint, buckets, sécurité
- **Paramètres API** : timeouts, retry, cache

#### **config.env - Variables d'Environnement**
- **Credentials de base de données**
- **Configuration email SMTP**
- **Paramètres de sécurité**
- **Options de développement**

## 21. API et Intégrations

### 21.1 Canaux de Communication IPC

#### **Canaux Electron Principaux**
```
🔌 COMMUNICATION INTER-PROCESSUS

Authentification :
├── login-user : Connexion utilisateur
├── logout-user : Déconnexion
└── check-session : Vérification session

Gestion des Rondes :
├── insert-ronde : Création nouvelle ronde
├── saveRondeData : Sauvegarde données ronde
├── terminer-ronde : Finalisation ronde
└── get-rondes-historique : Récupération historique

Gestion des Fichiers :
├── get-ronde-image : Récupération images
├── upload-image-minio : Upload vers MinIO
├── save-photo-to-ronde : Sauvegarde photos
└── generate-pdf-from-rapport : Génération PDF
```

### 21.2 Intégrations Externes Possibles

#### **APIs Disponibles**
- **Export vers ERP** : Données de rondes formatées
- **Intégration GMAO** : Maintenance préventive
- **Systèmes qualité** : Conformité et audits
- **Messagerie entreprise** : Notifications

#### **Formats d'Export**
- **JSON** : Structure complète des données
- **Excel** : Rapports formatés pour analyse
- **CSV** : Données brutes pour traitement
- **PDF** : Rapports finalisés

## 22. Base de Données

### 22.1 Schéma de Données

#### **Tables Principales**
```
🗄️ STRUCTURE BASE DE DONNÉES

users : Utilisateurs et authentification
├── Stockage des comptes utilisateurs
├── Gestion des rôles et permissions
└── Historique des connexions

ronde_types : Configuration des types de ronde
├── Métadonnées des types configurés
├── Stockage des fichiers Excel
└── Gestion des images associées

rondes : Sessions de ronde réalisées
├── Données de chaque ronde effectuée
├── Progression et statuts
└── Liens vers utilisateurs et types

mesures : Valeurs et vérifications
├── Réponses à chaque question
├── Photos et observations
└── Horodatage des saisies

rapports : Documents générés
├── PDFs des rapports finalisés
├── Métadonnées de génération
└── Statuts de validation
```

### 22.2 Relations et Contraintes

#### **Intégrité Référentielle**
- **Utilisateurs → Rondes** : Traçabilité opérateur
- **Types → Rondes** : Cohérence configuration
- **Rondes → Mesures** : Cascade de suppression
- **Rondes → Rapports** : Génération automatique

#### **Index et Performance**
- **Index sur dates** : Recherches temporelles rapides
- **Index sur statuts** : Filtrage efficace
- **Index composite** : Requêtes complexes optimisées

### 22.3 Sauvegarde et Archivage

#### **Stratégie de Sauvegarde**
- **Sauvegarde quotidienne** automatique
- **Rétention 30 jours** en ligne
- **Archivage annuel** hors ligne
- **Test de restauration** mensuel

## 23. Dépannage et FAQ

### 23.1 Problèmes Courants

#### **Problèmes de Connexion**
```
🔧 RÉSOLUTION PROBLÈMES CONNEXION

Symptôme : Impossible de se connecter
Causes possibles :
├── Credentials incorrects
├── Base de données indisponible
├── Réseau défaillant
└── Service arrêté

Solutions :
├── Vérifier identifiants utilisateur
├── Tester connectivité réseau
├── Redémarrer services
└── Consulter logs système
```

#### **Problèmes de Performance**
```
⚡ OPTIMISATION PERFORMANCE

Symptômes : Application lente
Causes fréquentes :
├── Base de données saturée
├── Images trop volumineuses
├── Cache non optimisé
└── Réseau congestionné

Actions correctives :
├── Optimiser requêtes SQL
├── Compresser images existantes
├── Vider cache navigateur
└── Vérifier bande passante
```

#### **Problèmes MinIO**
```
📦 RÉSOLUTION PROBLÈMES MINIO

Symptômes : Images non affichées
Vérifications :
├── Service MinIO démarré
├── Credentials corrects
├── Buckets créés
└── Firewall configuré

Solutions :
├── Redémarrer MinIO
├── Recréer buckets manquants
├── Vérifier configuration réseau
└── Réimporter images
```

### 23.2 Messages d'Erreur Fréquents

#### **Erreurs Base de Données**
- **"Connection refused"** : Service PostgreSQL arrêté
- **"Authentication failed"** : Mot de passe incorrect
- **"Database not found"** : Base non créée ou nom incorrect
- **"Permission denied"** : Droits insuffisants

#### **Erreurs MinIO**
- **"Access denied"** : Credentials MinIO incorrects
- **"Bucket not found"** : Bucket non créé ou supprimé
- **"Network timeout"** : Problème connectivité réseau
- **"SSL certificate error"** : Certificat auto-signé rejeté

### 23.3 Procédures de Diagnostic

#### **Diagnostic Rapide**
1. **Vérifier état des services** (PostgreSQL, MinIO)
2. **Tester connectivité réseau** 
3. **Consulter logs application**
4. **Vérifier espace disque**
5. **Tester avec utilisateur différent**

#### **Diagnostic Avancé**
1. **Analyse des logs détaillés**
2. **Monitoring performance base**
3. **Test des endpoints API**
4. **Vérification intégrité données**
5. **Audit configuration système**

---

# ANNEXES

## Annexe A. Scripts d'Installation

### A.1 Scripts de Sécurisation MinIO

#### **Script Sécurisation Simplifiée**
```
🔒 setup_minio_simple.bat

Fonctionnalités :
├── Génération credentials sécurisés
├── Configuration firewall Windows
├── Mise à jour configuration app
└── Validation fonctionnement

Prérequis : Aucun
Privilèges : Utilisateur standard
Durée : 2-3 minutes
```

#### **Script Sécurisation Complète**
```
🔐 securiser_minio_complet.bat

Fonctionnalités :
├── Tout du script simple +
├── Génération certificats SSL
├── Configuration HTTPS
└── Sécurisation maximale

Prérequis : OpenSSL installé
Privilèges : Administrateur requis
Durée : 5-10 minutes
```

### A.2 Scripts de Maintenance

#### **Sauvegarde Automatique**
- Script de sauvegarde quotidienne PostgreSQL
- Compression et archivage automatique
- Nettoyage des anciennes sauvegardes
- Notification en cas d'échec

#### **Optimisation Base de Données**
- Réindexation des tables principales
- Nettoyage des données temporaires
- Mise à jour des statistiques
- Vérification intégrité

## Annexe B. Schémas Techniques

### B.1 Architecture Système

#### **Schéma Global**
```
🏗️ ARCHITECTURE COMPLÈTE SYSTÈME

[Internet] ←→ [Firewall] ←→ [Application] ←→ [Base Données]
                                    ↓
                              [MinIO Storage]
```

#### **Flux de Données**
```
📊 FLUX TRAITEMENT RONDE

Opérateur → Interface → Validation → Sauvegarde → Rapport → Email
    ↓         ↓           ↓           ↓          ↓        ↓
  Saisie   Contrôles   Business    PostgreSQL  PDF    SMTP
  Mobile   Qualité     Rules       + MinIO    Generate Send
```

### B.2 Schémas Réseau

#### **Topologie Réseau Recommandée**
- Serveur central avec base de données
- Postes clients connectés via LAN
- Firewall avec règles restrictives
- Accès externe via VPN uniquement

## Annexe C. Exemples de Configuration

### C.1 Fichier Excel Type Complet

#### **Configuration Sécurité Incendie**
- 12 étapes de vérification
- 45 questions de contrôle
- 15 photos requises
- Durée estimée 35 minutes

### C.2 Templates Email

#### **Rapport Standard**
- Template HTML responsive
- Variables dynamiques intégrées
- Compatible tous clients email
- Version texte alternative

#### **Rapport Incident**
- Priorité haute avec accusé réception
- Escalade automatique si non lu
- Notification SMS optionnelle
- Pièces jointes photos

## Annexe D. Glossaire

### D.1 Termes Techniques

**API** : Interface de Programmation d'Application
**Bucket** : Conteneur de stockage MinIO
**IPC** : Communication Inter-Processus
**MinIO** : Serveur de stockage compatible S3
**PostgreSQL** : Système de gestion base de données
**SSL/TLS** : Protocoles de chiffrement sécurisé

### D.2 Termes Métier

**Conformité** : Respect des critères de validation
**Étape** : Unité de vérification dans une ronde
**Non-conformité** : Élément ne respectant pas les critères
**Opérateur** : Utilisateur réalisant les rondes
**Ronde** : Séquence de vérifications à effectuer
**Type de ronde** : Modèle de ronde configurable

---

# CONCLUSION

## Résumé de la Documentation

Cette documentation complète couvre tous les aspects de l'**Application de Gestion des Rondes** :

### ✅ **Couverture Fonctionnelle**
- **Guide utilisateur complet** pour opérateurs
- **Manuel administrateur détaillé**
- **Procédures d'installation sécurisées**
- **Architecture technique documentée**
- **Référence complète du système**

### 🎯 **Public Cible**
- **Opérateurs** : Utilisation quotidienne de l'application
- **Administrateurs** : Configuration et gestion du système
- **Équipes IT** : Installation et maintenance technique
- **Direction** : Compréhension globale et bénéfices

### 📊 **Points Clés de l'Application**
- **Digitalisation complète** des rondes papier
- **Génération automatique** de rapports PDF
- **Stockage centralisé sécurisé** (PostgreSQL + MinIO)
- **Interface intuitive** et guidée
- **Multi-utilisateurs** avec gestion des rôles
- **Traçabilité complète** des interventions
- **Gestion des types de rondes** : Configuration flexible des modèles de rondes selon les besoins métier
- **Monitoring système intégré** : Tableau de bord de santé en temps réel pour surveiller l'état des services (PostgreSQL, MinIO), les métriques système et les logs d'application

### 🚀 **Bénéfices Attendus**
- **Gain de productivité** : 70% de réduction temps saisie
- **Amélioration qualité** : Élimination erreurs transcription
- **Sécurité renforcée** : Stockage centralisé et chiffré
- **Traçabilité totale** : Audit complet des actions
- **Accessibilité** : Disponible depuis tous les postes

### 🔧 **Recommandations de Déploiement**
1. **Commencer par la sécurisation** MinIO (obligatoire)
2. **Former les utilisateurs** avant mise en production
3. **Tester avec un type de ronde pilote**
4. **Déployer progressivement** par équipe
5. **Assurer suivi et support** initial

L'application est maintenant prête pour un **déploiement professionnel sécurisé** dans votre environnement de production.

---

**📞 Support et Contact**
Pour toute question technique ou fonctionnelle, contactez l'équipe de développement.

**Version Document :** 2.0  
**Date de Publication :** Septembre 2024  
**Prochaine Révision :** Décembre 2024

