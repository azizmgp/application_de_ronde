# Architecture Complète - Application de Gestion des Rondes V3

## 📋 Prompt pour Miro / ChatGPT / Diagramme

```
Crée un schéma d'architecture détaillé pour une application Electron de gestion de rondes avec les composants suivants :

COMPOSANTS PRINCIPAUX :
1. Application Electron Desktop (Windows)
   - Main Process (Node.js)
   - Renderer Process (HTML/JS)
   - IPC Communication
   - Electron Store (configuration persistante)

2. Base de données
   - PostgreSQL (serveur central - mode ONLINE)
   - SQLite (base locale - mode OFFLINE)
   - Service Hybride (HybridDBService) qui gère le basculement

3. Stockage de fichiers
   - MinIO (serveur S3-compatible - mode ONLINE)
   - Système de fichiers local (mode OFFLINE)
   - Service Hybride (HybridMinioService) qui gère le basculement

4. Système de détection réseau
   - Network Indicator Component
   - Ping temps réel (serveur + Google + Cloudflare)
   - Événements online/offline natifs du navigateur
   - Mise à jour automatique du mode (online/offline)

5. File d'attente d'actions (Action Queue Service)
   - Table SQLite : pending_actions
   - Gestion des actions en attente (SEND_EMAIL, SYNC_DATA)
   - Worker en arrière-plan
   - Statuts : PENDING, PROCESSING, DONE, ERROR

FLUX DE DONNÉES - MODE ONLINE :
1. Utilisateur démarre une ronde
   → Données enregistrées dans PostgreSQL
   → Photos uploadées vers MinIO
   → Vérifications stockées en temps réel

2. Utilisateur termine et valide le rapport
   → Rapport HTML généré
   → Sauvegarde dans PostgreSQL (table rapports)
   → PDF uploadé vers MinIO
   → Action SEND_EMAIL créée dans pending_actions (SQLite)
   → Statut : rapport_valide = TRUE

3. Envoi d'email
   → Utilisateur clique "Envoyer par mail" OU File d'attente
   → Action SEND_EMAIL traitée manuellement
   → Email envoyé via Nodemailer (SMTP)
   → Statut action : DONE
   → Destinataires : configurations pré-enregistrées + manuels

FLUX DE DONNÉES - MODE OFFLINE :
1. Détection perte de connexion
   → Network Indicator bascule en "Hors ligne"
   → app_mode = 'offline' (electron-store + localStorage)
   → Event 'app-mode-changed' dispatché
   → Boutons email désactivés

2. Utilisateur démarre une ronde offline
   → ID avec suffixe "-O" (ex: A-0149-O)
   → Données enregistrées dans SQLite (rondes_offline)
   → Photos sauvegardées dans /data/storage_offline/
   → Vérifications stockées localement

3. Utilisateur termine et valide le rapport offline
   → Rapport HTML généré
   → Sauvegarde dans SQLite (rapports_offline)
   → Action SEND_EMAIL en attente dans pending_actions
   → sync_status = 'pending'

4. Reconnexion détectée
   → Network Indicator bascule en "En ligne"
   → app_mode = 'online'
   → Boutons email réactivés
   → Toast notification "Connexion rétablie"

SYNCHRONISATION (Offline → Online) :
1. Utilisateur clique sur "Synchroniser" (historique)
   → Récupération des rondes offline non synchronisées
   → Pour chaque ronde :
     a. Création dans PostgreSQL (nouveau ID sans suffixe -O)
     b. Upload des photos vers MinIO
     c. Création du rapport dans PostgreSQL
     d. Mise à jour sync_status = 'synced' dans SQLite
     e. Mise à jour id_lisible avec le nouveau ID online

2. Données conservées en local même après sync
   → Permet l'accès hors ligne à l'historique
   → rondes_offline conserve les anciennes rondes

GESTION DES UTILISATEURS :
- Mode ONLINE : Gestion complète (ajout, modification, suppression)
- Mode OFFLINE : 
  → Gestion désactivée (boutons grisés)
  → Warning banner affiché
  → Sécurité : empêche la création d'utilisateurs orphelins

PAGES PRINCIPALES :
1. page_accueil.html (Tableau de bord)
2. nouvelle_ronde.html (Sélection type de ronde)
3. ronde.html (Exécution de la ronde - étapes/vérifications)
4. rapport_ronde.html (Visualisation + Validation + Export PDF + Email)
5. historique.html (Liste des rondes terminées + Sync)
6. file_attente_emails.html (Gestion emails en attente)
7. gestion_utilisateurs.html (Admin - CRUD utilisateurs)
8. configuration_email.html (Config SMTP)

COMPOSANTS RÉUTILISABLES :
- network-indicator.js (Indicateur réseau - 18 pages)
- Toast notifications (Messages temporaires)
- Modal d'envoi d'email (Destinataires pré-configurés + manuels)

TECHNOLOGIES :
- Electron 28+
- Node.js + Express.js (backend IPC handlers)
- PostgreSQL 14+ (base centrale)
- SQLite 3 (base locale)
- MinIO (stockage S3)
- Nodemailer (emails)
- html2pdf.js (génération PDF)
- bcrypt (hachage mots de passe)
- XLSX (parsing fichiers Excel pour configurations de rondes)

SÉCURITÉ :
- Authentification par email/mot de passe (bcrypt)
- Rôles : admin, utilisateur
- IPC channels whitelistés (preload.js)
- Tokens de session (localStorage)
- WireGuard VPN pour accès distant

Le schéma doit montrer :
- Les flux bidirectionnels entre composants
- Les points de basculement online/offline
- La file d'attente comme zone tampon
- Les événements déclencheurs de synchronisation
- Les différents états des données (pending, synced, error)
- L'architecture en couches (UI → IPC → Services → DB/Storage)

Style visuel : Moderne, professionnel, couleurs distinctes pour online (bleu) et offline (orange), utilise des icônes représentatives.
```

---

## 🎨 Schéma d'Architecture (Format Texte)

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                        APPLICATION ELECTRON DESKTOP                              │
│                              (Windows Client)                                    │
└─────────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
        ┌────────────────────────────────────────────────────────────┐
        │          COMPOSANT DÉTECTION RÉSEAU                         │
        │  ┌────────────────────────────────────────────────────┐   │
        │  │  Network Indicator Component                        │   │
        │  │  • navigator.onLine API                            │   │
        │  │  • Ping temps réel (30s)                           │   │
        │  │  • Targets: Server + Google + Cloudflare           │   │
        │  │  • Event: 'app-mode-changed'                       │   │
        │  └────────────────────────────────────────────────────┘   │
        └────────────────────────────────────────────────────────────┘
                        │                              │
                        ▼                              ▼
        ┌──────────────────────┐        ┌──────────────────────┐
        │   MODE ONLINE (🟢)   │        │  MODE OFFLINE (🟠)   │
        │                      │        │                      │
        │  app_mode='online'   │        │  app_mode='offline'  │
        │  Réseau disponible   │        │  Réseau indisponible │
        └──────────────────────┘        └──────────────────────┘
                │                                    │
                ▼                                    ▼
┌───────────────────────────────┐    ┌───────────────────────────────┐
│   SERVICES ONLINE (🟢)        │    │   SERVICES OFFLINE (🟠)       │
├───────────────────────────────┤    ├───────────────────────────────┤
│                               │    │                               │
│  📊 PostgreSQL (Serveur)      │    │  📊 SQLite (Local)            │
│     • rondes                  │    │     • rondes_offline          │
│     • rapports                │    │     • rapports_offline        │
│     • users                   │    │     • ronde_types_offline     │
│     • ronde_types             │    │     • pending_actions         │
│     • email_configs           │    │                               │
│     • verifications           │    │  📁 Système fichiers local    │
│                               │    │     /data/storage_offline/    │
│  📦 MinIO (S3)                │    │     /data/photos/             │
│     • ronde-photos            │    │                               │
│     • ronde-rapports          │    │  ⚠️ Gestion users désactivée  │
│     • ronde-exports           │    │                               │
│                               │    │                               │
│  ✅ Gestion users complète    │    │                               │
└───────────────────────────────┘    └───────────────────────────────┘
                │                                    │
                │                                    │
                └────────────┬───────────────────────┘
                             ▼
        ┌─────────────────────────────────────────────────┐
        │   📋 FILE D'ATTENTE DES ACTIONS (SQLite)        │
        │        Table: pending_actions                   │
        ├─────────────────────────────────────────────────┤
        │                                                 │
        │  Colonnes:                                      │
        │  • id (INTEGER PRIMARY KEY)                     │
        │  • type (TEXT): SEND_EMAIL, SYNC_DATA           │
        │  • payload (JSON): données de l'action          │
        │  • status (TEXT): PENDING, PROCESSING,          │
        │                   DONE, ERROR                   │
        │  • created_at (TIMESTAMP)                       │
        │  • processed_at (TIMESTAMP)                     │
        │  • error (TEXT)                                 │
        │                                                 │
        │  Actions:                                       │
        │  ✉️ SEND_EMAIL                                  │
        │     → Envoi emails rapports (manuel)            │
        │     → Filtrage par user_email                   │
        │     → Admin voit tout                           │
        │                                                 │
        │  🔄 SYNC_DATA (futur)                           │
        │     → Synchronisation rondes offline            │
        └─────────────────────────────────────────────────┘
                             │
                             ▼
        ┌─────────────────────────────────────────────────┐
        │   ACTION QUEUE SERVICE (Worker)                 │
        │  • Traitement en arrière-plan                   │
        │  • Skip actions SEND_EMAIL (manuel uniquement)  │
        │  • Retry automatique sur ERROR                  │
        └─────────────────────────────────────────────────┘


═══════════════════════════════════════════════════════════════════════════════
                            FLUX UTILISATEUR
═══════════════════════════════════════════════════════════════════════════════

┌─────────────────────────────────────────────────────────────────────────────┐
│  1️⃣  CRÉATION ET EXÉCUTION D'UNE RONDE                                      │
└─────────────────────────────────────────────────────────────────────────────┘

   Utilisateur                      Online                        Offline
      │                               │                              │
      ├─► Sélection type ronde        │                              │
      │                               │                              │
      ├─► Démarrage ronde             │                              │
      │                               │                              │
      │   ID généré: A-0149           │      ID généré: A-0149-O     │
      │   ↓                           │      ↓                       │
      │   PostgreSQL                  │      SQLite                  │
      │   (table: rondes)             │      (table: rondes_offline) │
      │                               │                              │
      ├─► Étapes et vérifications     │                              │
      │                               │                              │
      │   Photos → MinIO              │      Photos → /storage_off/  │
      │   Données → PostgreSQL        │      Données → SQLite        │
      │                               │                              │
      ├─► Fin de ronde                │                              │
      │   statut = 'termine'          │      statut = 'termine'      │
      │                               │      sync_status = 'pending' │


┌─────────────────────────────────────────────────────────────────────────────┐
│  2️⃣  VALIDATION DU RAPPORT                                                  │
└─────────────────────────────────────────────────────────────────────────────┘

   Utilisateur                      Online                        Offline
      │                               │                              │
      ├─► Consulte rapport            │                              │
      │   (rapport_ronde.html)        │                              │
      │                               │                              │
      ├─► Clique "Valider rapport"    │                              │
      │   Boutons grisés ───────────┐ │                              │
      │   (avant validation)         │ │                              │
      │                              │ │                              │
      │   ✅ Validation effectuée     │ │                              │
      │                              │ │                              │
      │   • rapport_valide = TRUE    │ │      • rapport_valide = 1    │
      │   • Sauvegarde PostgreSQL    │ │      • Sauvegarde SQLite     │
      │   • PDF → MinIO              │ │      • PDF → local           │
      │   • ACTION créée:            │ │      • ACTION créée:         │
      │     ↓                        │ │        ↓                     │
      │   pending_actions            │ │      pending_actions         │
      │     type: SEND_EMAIL         │ │        type: SEND_EMAIL      │
      │     status: PENDING          │ │        status: PENDING       │
      │     payload: {               │ │        payload: {            │
      │       rondeId,               │ │          rondeId,            │
      │       user_email,            │ │          user_email,         │
      │       user_nom,              │ │          user_nom            │
      │       user_prenom            │ │        }                     │
      │     }                        │ │                              │
      │                              │ │                              │
      │   Boutons activés 🟠 ◄───────┘ │      Boutons restent grisés  │
      │   (Envoyer email / Export PDF) │      (pas de connexion)      │


┌─────────────────────────────────────────────────────────────────────────────┐
│  3️⃣  ENVOI D'EMAIL                                                          │
└─────────────────────────────────────────────────────────────────────────────┘

   Utilisateur                      Online                        Offline
      │                               │                              │
      ├─► Option 1: Bouton direct     │                              │
      │   "Envoyer par mail"          │      ⛔ Désactivé             │
      │   (page rapport)              │      Toast: "Hors ligne"     │
      │                               │                              │
      ├─► Option 2: File d'attente    │                              │
      │   file_attente_emails.html    │      ⛔ Boutons désactivés    │
      │                               │      Toast: "Connexion req." │
      │   ┌──────────────────────┐    │                              │
      │   │ Modal d'envoi        │    │                              │
      │   │ • Destinataires ☑️   │    │                              │
      │   │   (pré-configurés)   │    │                              │
      │   │ • Manuels (input)    │    │                              │
      │   └──────────────────────┘    │                              │
      │                               │                              │
      │   Email envoyé via SMTP       │                              │
      │   ↓                           │                              │
      │   Action status = DONE        │      Action reste PENDING    │
      │   Toast: "Email envoyé ✅"    │                              │


┌─────────────────────────────────────────────────────────────────────────────┐
│  4️⃣  SYNCHRONISATION OFFLINE → ONLINE                                       │
└─────────────────────────────────────────────────────────────────────────────┘

   Événement: Reconnexion détectée
      │
      ├─► Network Indicator: "En ligne" 🟢
      │
      ├─► app_mode = 'online'
      │
      ├─► Event 'app-mode-changed' dispatché
      │   ↓
      │   Toutes les pages écoutent
      │   • Boutons emails réactivés
      │   • Toast: "Connexion rétablie"
      │
      ├─► Utilisateur va dans Historique
      │
      ├─► Clique "Synchroniser" sur ronde offline
      │   (ID: A-0149-O)
      │
      │   ÉTAPES DE SYNC:
      │   1. Création ronde dans PostgreSQL
      │      → Nouveau ID: A-0150
      │   
      │   2. Upload photos vers MinIO
      │      rondes_offline → MinIO bucket
      │   
      │   3. Création rapport PostgreSQL
      │      rapports_offline → rapports
      │   
      │   4. Mise à jour SQLite
      │      sync_status = 'synced'
      │      id_lisible = 'A-0150'
      │   
      │   5. Action SEND_EMAIL devient disponible
      │      (avec le nouvel ID online)
      │
      └─► Toast: "Synchronisation réussie ✅"


═══════════════════════════════════════════════════════════════════════════════
                        ARCHITECTURE EN COUCHES
═══════════════════════════════════════════════════════════════════════════════

┌─────────────────────────────────────────────────────────────────────────────┐
│  COUCHE 1: INTERFACE UTILISATEUR (Renderer Process)                         │
├─────────────────────────────────────────────────────────────────────────────┤
│  • HTML/CSS/JavaScript                                                       │
│  • Pages: accueil, nouvelle-ronde, ronde, rapport, historique, etc.         │
│  • Composants: network-indicator.js, toasts, modals                         │
│  • LocalStorage: user, app_mode, rondeActuelle*, verifications             │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      │ IPC Communication
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  COUCHE 2: PRELOAD BRIDGE (Sécurité)                                        │
├─────────────────────────────────────────────────────────────────────────────┤
│  • preload.js                                                                │
│  • Whitelist IPC channels                                                   │
│  • Expose window.electron.invoke()                                          │
│  • Validation des paramètres                                                │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│  COUCHE 3: MAIN PROCESS (Backend Logic)                                     │
├─────────────────────────────────────────────────────────────────────────────┤
│  • main.js (IPC Handlers)                                                   │
│  • 100+ handlers pour toutes les opérations                                 │
│  • Authentification, CRUD rondes, rapports, emails, sync                    │
│  • Gestion des erreurs et logs                                              │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                         ┌────────────┼────────────┐
                         ▼            ▼            ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  COUCHE 4: SERVICES (Business Logic)                                       │
├────────────────────────────────────────────────────────────────────────────┤
│  • HybridDBService (PostgreSQL/SQLite)                                     │
│  • HybridMinioService (MinIO/FileSystem)                                   │
│  • ActionQueueService (pending_actions worker)                             │
│  • EmailService (Nodemailer)                                               │
│  • PDFService (html2pdf.js → save_pdf_to_db.js)                           │
│  • SyncService (offline-db-service.js)                                     │
└────────────────────────────────────────────────────────────────────────────┘
                                      │
                         ┌────────────┼────────────┐
                         ▼            ▼            ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  COUCHE 5: PERSISTANCE (Data Storage)                                      │
├────────────────────────────────────────────────────────────────────────────┤
│  Online:                           Offline:                                │
│  • PostgreSQL (central)            • SQLite (local)                        │
│  • MinIO (S3 storage)              • File System (/data/)                  │
│                                                                             │
│  Configuration:                    Queue:                                  │
│  • Electron Store (app_mode)      • SQLite (pending_actions)              │
│  • LocalStorage (session)                                                  │
└────────────────────────────────────────────────────────────────────────────┘


═══════════════════════════════════════════════════════════════════════════════
                         POINTS CRITIQUES
═══════════════════════════════════════════════════════════════════════════════

🔴 BASCULEMENT ONLINE ↔ OFFLINE
   • Détection: Network Indicator (ping + navigator.onLine)
   • Timeout connexion PostgreSQL: 300ms (rapide)
   • Timeout connexion MinIO: 500ms (rapide)
   • Event 'app-mode-changed' pour réactivité UI
   • Pas de tentative de connexion si app_mode='offline'

🔴 FILE D'ATTENTE (pending_actions)
   • Zone tampon entre validation et envoi
   • Actions SEND_EMAIL toujours manuelles (jamais auto)
   • Filtrage par user_email (sauf admin)
   • Permet historique des envois (status: DONE)
   • Suppression possible des actions terminées

🔴 SYNCHRONISATION
   • Déclenchée manuellement depuis Historique
   • Rondes avec sync_status='pending' uniquement
   • Création nouveau ID online (sans suffixe -O)
   • Conservation données offline pour accès hors ligne
   • Photos migrées vers MinIO
   • Rapports migrés vers PostgreSQL

🔴 GESTION UTILISATEURS
   • Online: CRUD complet (admin uniquement)
   • Offline: Désactivé (warning + boutons grisés)
   • Prévention création utilisateurs orphelins

🔴 RAPPORTS
   • Génération HTML identique online/offline
   • Export PDF via html2pdf.js
   • Étapes non effectuées affichées avec badge "NON EFFECTUÉE"
   • Justifications de skip visibles dans le rapport
   • Annexe photos (2 par page)


═══════════════════════════════════════════════════════════════════════════════
                         STACK TECHNIQUE DÉTAILLÉE
═══════════════════════════════════════════════════════════════════════════════

Frontend (Renderer):
  • HTML5, CSS3, JavaScript ES6+
  • Font Awesome (icônes)
  • html2pdf.js (export PDF)
  • LocalStorage API
  • Navigator API (onLine, online/offline events)

Backend (Main Process):
  • Node.js 18+
  • Electron 28+
  • Express.js (non utilisé en IPC, uniquement pour serveur séparé si besoin)

Base de données:
  • PostgreSQL 14+ (pg module)
  • SQLite 3 (better-sqlite3 module)

Stockage:
  • MinIO (minio module)
  • File System (fs module)

Emails:
  • Nodemailer (SMTP)
  • Configurations multiples (actif/inactif)

Configuration:
  • dotenv (variables d'environnement)
  • electron-store (persistance app_mode)
  • config.json (timeouts)

Parsing:
  • XLSX (fichiers Excel pour types de rondes)

Sécurité:
  • bcryptjs (hachage mots de passe)
  • Rôles: admin, utilisateur
  • IPC whitelist (preload.js)

Monitoring:
  • Logs JSON (app-logs.json)
  • Page monitoring.html (admin)
  • Métriques temps réel

Développement:
  • electron-reload (hot reload)
  • nodemon (auto-restart serveur)
```

---

## 📊 Statistiques du Projet

- **Fichiers principaux**: ~50 fichiers
- **Pages HTML**: 22 pages
- **IPC Handlers**: 100+ handlers dans main.js
- **Lignes de code main.js**: ~8700 lignes
- **Composants réseau**: Intégré dans 18 pages
- **Base SQLite locale**: 8 tables principales
- **Base PostgreSQL**: 10+ tables
- **Buckets MinIO**: 3 buckets (photos, rapports, exports)

---

## 🎯 Fonctionnalités Clés Implémentées (Version Actuelle)

### ✅ Mode Hybride Online/Offline
- Détection réseau temps réel (ping + events)
- Basculement automatique transparent
- Indicateur visuel sur toutes les pages
- Timeouts optimisés (300-500ms)

### ✅ Gestion des Rondes
- Création depuis types Excel
- Étapes et vérifications dynamiques
- Questions conditionnelles
- Photos multi-upload
- Progression sauvegardée
- Reprise possible

### ✅ Rapports
- Génération HTML professionnelle
- Toutes les étapes affichées (même non effectuées)
- Justifications de skip visibles
- Export PDF optimisé
- Annexe photos (2/page)

### ✅ Emails
- File d'attente SQLite
- Envoi manuel uniquement
- Destinataires pré-configurés + manuels
- Filtrage par utilisateur
- Historique des envois
- Modal unifié

### ✅ Synchronisation
- Manuelle depuis Historique
- Rondes offline → online
- Photos migrées vers MinIO
- Conservation données locales
- Nouveau ID généré

### ✅ Sécurité & Admin
- Authentification bcrypt
- Rôles (admin/user)
- Gestion users désactivée offline
- Monitoring centralisé
- Logs JSON détaillés

---

## 📅 Date de Version

**Version actuelle**: Janvier 2026
**Dernière mise à jour architecture**: 21 janvier 2026

