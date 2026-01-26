# 🔄 Synchronisation Automatique - Guide Complet

## 📋 Vue d'ensemble

La synchronisation automatique permet de synchroniser intelligemment et automatiquement les rondes effectuées en mode offline vers le serveur PostgreSQL/MinIO, sans intervention manuelle de l'utilisateur.

## ✨ Fonctionnalités

### 1. **Déclenchement Automatique**

La synchronisation se déclenche automatiquement dans les cas suivants :

- ✅ **À la reconnexion réseau** : Dès que l'application détecte que la connexion internet est rétablie (délai de stabilisation: 2 secondes)
- ✅ **Au démarrage de l'application** : Si l'application démarre en mode online et qu'il y a des rondes à synchroniser (délai: 5 secondes)
- ✅ **Manuellement** : Via le bouton "Synchroniser maintenant" sur la page Synchronisation

### 2. **Synchronisation Intelligente**

- **Priorité** : Les rondes validées sont synchronisées en premier
- **Throttling** : Pause de 500ms entre chaque ronde pour ne pas surcharger le réseau
- **Upload par batch** : Maximum 3 photos en parallèle pour optimiser la vitesse
- **Retry automatique** : Jusqu'à 3 tentatives en cas d'échec (délai: 5 secondes entre chaque tentative)

### 3. **Suivi en Temps Réel**

Sur la page **Synchronisation** (`src/pages/synchronisation.html`), vous pouvez suivre :

- 📊 **Statut de la synchronisation** : Active, Inactive, En pause
- 📈 **Progression en direct** : Barre de progression pour la ronde en cours
- 📋 **File d'attente** : Liste des rondes en attente de synchronisation
- ⏱️ **Temps restant estimé** : Estimation du temps restant pour la ronde en cours
- 📝 **Étape actuelle** : Message indiquant l'étape en cours (création ronde, upload photos, migration rapport, etc.)

### 4. **Contrôles**

- ⏸️ **Pause** : Mettre en pause la synchronisation en cours
- ▶️ **Reprendre** : Reprendre une synchronisation en pause
- 🔄 **Synchroniser maintenant** : Déclencher manuellement une synchronisation

## 🏗️ Architecture

### Composants Créés/Modifiés

1. **`src/services/auto-sync-service.js`** ✨ NOUVEAU
   - Service principal gérant la logique de synchronisation automatique
   - Gère la file d'attente, les retry, le throttling, les événements

2. **`src/main.js`**
   - Ajout des IPC handlers: `start-auto-sync`, `get-sync-status`, `pause-sync`, `resume-sync`, `get-sync-queue`, `subscribe-sync-events`, `sync-single-ronde`
   - Ajout du déclenchement automatique au démarrage de l'application (ligne ~1370)

3. **`src/preload.js`**
   - Ajout des canaux IPC autorisés pour la synchronisation automatique
   - Ajout de la fonction `receive` pour écouter les événements du main process

4. **`src/db/offline-db-service.js`**
   - Mise à jour de la table `sync_history` pour stocker les détails de chaque synchronisation

5. **`src/components/network-indicator.js`**
   - Ajout du déclenchement automatique lors de la reconnexion (ligne ~286)
   - Délai de 2 secondes pour stabilisation de la connexion

6. **`src/pages/synchronisation.html`**
   - Ajout d'une section complète pour la synchronisation automatique EN TEMPS RÉEL
   - Affichage de la progression, file d'attente, contrôles
   - Abonnement aux événements de synchronisation pour mise à jour en temps réel

## 📊 Processus de Synchronisation

Pour chaque ronde offline :

1. **Création de la ronde** dans PostgreSQL (10% de progression)
2. **Upload des photos** vers MinIO (20% → 80%)
   - Upload par batch de 3 photos max en parallèle
   - Chaque photo est uploadée et référencée dans PostgreSQL
3. **Migration du rapport** (80% → 90%)
   - Le rapport HTML est copié dans PostgreSQL
4. **Mise à jour locale** (90% → 100%)
   - Mise à jour du statut `sync_status = 'synced'` dans SQLite
   - Mise à jour des actions d'email en attente avec le nouvel ID de ronde

## 🎯 Événements en Temps Réel

Le service émet les événements suivants (écoutables via `subscribe-sync-events`) :

- `queue-updated` : La file d'attente a été mise à jour
- `sync-started` : La synchronisation a démarré
- `sync-progress` : Progression d'une ronde (avec %, message, stats)
- `ronde-synced` : Une ronde a été synchronisée (succès ou échec)
- `sync-completed` : Toute la synchronisation est terminée
- `sync-paused` : Synchronisation mise en pause
- `sync-resumed` : Synchronisation reprise
- `sync-retry` : Tentative de retry en cours

## 📝 Table sync_history

Chaque synchronisation est enregistrée dans SQLite :

```sql
CREATE TABLE sync_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_email TEXT,
    timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    ronde_id TEXT,              -- ID offline (ex: A-0001-O)
    new_ronde_id TEXT,          -- Nouvel ID online (ex: A-0150)
    status TEXT NOT NULL,       -- 'success' ou 'error'
    duration_ms INTEGER,        -- Durée en millisecondes
    photos_count INTEGER,       -- Nombre de photos
    error TEXT,                 -- Message d'erreur si échec
    retries INTEGER DEFAULT 0   -- Nombre de tentatives
);
```

## 🚀 Utilisation

### Pour l'utilisateur

1. **Effectuez des rondes en mode offline** comme d'habitude
2. **Validez les rapports**
3. **Reconnectez-vous à internet** → La synchronisation démarre automatiquement ✅
4. **Consultez la page Synchronisation** pour suivre la progression en temps réel

### Pas d'intervention nécessaire !

Le système est **100% automatique** et fonctionne en arrière-plan sans bloquer l'interface.

## ⚙️ Configuration

### Paramètres modifiables (dans `auto-sync-service.js`)

```javascript
this.config = {
    maxRetries: 3,              // Nombre de tentatives en cas d'échec
    retryDelay: 5000,           // Délai entre chaque retry (ms)
    throttleDelay: 500,         // Délai entre chaque ronde (ms)
    maxConcurrentUploads: 3     // Nombre de photos en parallèle
};
```

## 🔧 Dépannage

### La synchronisation ne démarre pas automatiquement

1. Vérifiez que vous êtes bien en mode **online** (indicateur réseau en haut à droite)
2. Vérifiez qu'il y a bien des rondes offline à synchroniser
3. Consultez la console Electron (F12) pour les logs `[AUTO-SYNC]`

### Une ronde échoue plusieurs fois

1. Vérifiez votre connexion internet
2. Vérifiez que PostgreSQL et MinIO sont accessibles
3. Consultez l'historique de synchronisation pour voir le message d'erreur détaillé
4. La ronde reste en statut `sync_status = 'pending'` dans SQLite et sera retentée au prochain démarrage

### Performances lentes

1. Réduisez `maxConcurrentUploads` dans la config
2. Augmentez `throttleDelay` pour plus d'espace entre les rondes
3. Vérifiez votre bande passante internet

## 📈 Performances

- **Non-bloquant** : La synchronisation se fait en arrière-plan, l'UI reste fluide
- **Optimisé** : Upload par batch, throttling, retry intelligent
- **Transparent** : L'utilisateur peut continuer à utiliser l'application pendant la synchronisation

## 🎉 Avantages

✅ **Zéro intervention manuelle** : Tout est automatique  
✅ **Fiable** : Retry automatique, gestion d'erreurs robuste  
✅ **Transparent** : Suivi en temps réel, notifications  
✅ **Performant** : Aucun lag, aucune dégradation de performance  
✅ **Intelligent** : Priorité aux rondes validées, throttling adaptatif  

---

**Note** : Ce système remplace complètement l'ancien système de synchronisation manuelle. Les rondes sont maintenant synchronisées automatiquement, de manière intelligente et performante ! 🚀
