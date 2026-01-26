# 🔄 Gestion des Rondes Hybrides (Online → Offline)

## 📋 Scénario

**Question :** Si au moment de lancer une nouvelle ronde, l'application était **en ligne** (donc un ID normal comme `A-0169`), et **en cours de ronde** l'utilisateur perd la connexion, que se passe-t-il ? Comment se synchronise cette ronde ?

## ✅ Comportement Actuel (Après Correction)

### 1. **Détection Automatique du Mode Offline**

Quand la connexion est perdue pendant une ronde :

1. ✅ Le `network-indicator.js` détecte la perte de connexion
2. ✅ Il met à jour `localStorage` et `electron-store` à `'offline'`
3. ✅ La fonction `isAppInOfflineMode()` détecte le mode offline
4. ✅ Les prochaines sauvegardes automatiques (`save-ronde-data`) **détectent automatiquement** le mode offline

### 2. **Sauvegarde en SQLite**

Quand une ronde qui a commencé en ligne perd la connexion :

- ✅ **L'ID reste le même** : `A-0169` (pas de suffixe `-O`)
- ✅ **La ronde est sauvegardée en SQLite** dans `rondes_offline`
- ✅ **Le champ `sync_status` est mis à `'pending'`**
- ✅ **Toutes les données sont stockées localement** (vérifications, photos, etc.)

### 3. **Synchronisation Automatique**

Quand la connexion revient :

1. ✅ Le service `auto-sync-service.js` scanne les rondes avec `sync_status = 'pending'`
2. ✅ Il trouve la ronde `A-0169` (sans `-O`)
3. ✅ Il vérifie si une ronde avec cet ID existe déjà en PostgreSQL
4. ✅ **Si elle existe** : Met à jour la ronde existante
5. ✅ **Si elle n'existe pas** : Crée une nouvelle ronde avec un nouvel ID (ex: `A-0170`)

## 🔧 Corrections Appliquées

### Correction 1 : Détection du Mode Offline

**Avant :**
```javascript
const isOffline = isRondeOffline(id_lisible); // Ne détectait que les IDs avec -O
```

**Après :**
```javascript
const isOfflineById = isRondeOffline(id_lisible);
const isOfflineByMode = isAppInOfflineMode(); // Détecte aussi le mode global
const isOffline = isOfflineById || isOfflineByMode;
```

### Correction 2 : Requête SQL pour Reprise

**Avant :**
```sql
SELECT r.heure_debut, r.heure_fin FROM rondes_offline ...
-- ❌ Erreur: colonnes inexistantes
```

**Après :**
```sql
SELECT r.id, r.id_lisible, ... FROM rondes_offline ...
-- ✅ Colonnes existantes uniquement
```

## 📊 Flux Complet

```
┌─────────────────────────────────────────────────────────────┐
│ 1. DÉMARRAGE RONDE (En ligne)                               │
│    ID généré: A-0169                                        │
│    Sauvegarde: PostgreSQL                                   │
└─────────────────────────────────────────────────────────────┘
                    │
                    ▼
┌─────────────────────────────────────────────────────────────┐
│ 2. PERTE DE CONNEXION (Pendant la ronde)                    │
│    Network Indicator détecte → Mode: OFFLINE                │
│    Prochaines sauvegardes → SQLite                          │
└─────────────────────────────────────────────────────────────┘
                    │
                    ▼
┌─────────────────────────────────────────────────────────────┐
│ 3. CONTINUATION EN OFFLINE                                  │
│    ID reste: A-0169 (pas de -O)                             │
│    Sauvegarde: SQLite (rondes_offline)                      │
│    sync_status: 'pending'                                   │
└─────────────────────────────────────────────────────────────┘
                    │
                    ▼
┌─────────────────────────────────────────────────────────────┐
│ 4. RECONNEXION                                               │
│    Auto-sync détecte la ronde A-0169                        │
│    Vérifie si elle existe en PostgreSQL                     │
└─────────────────────────────────────────────────────────────┘
                    │
        ┌───────────┴───────────┐
        │                       │
        ▼                       ▼
┌───────────────┐      ┌──────────────────┐
│ EXISTE DÉJÀ   │      │ N'EXISTE PAS      │
│ → UPDATE      │      │ → CREATE (A-0170) │
└───────────────┘      └──────────────────┘
```

## ⚠️ Cas Particuliers

### Cas 1 : Ronde Commencée en Ligne, Terminée en Offline

- ✅ **ID** : `A-0169` (pas de `-O`)
- ✅ **Sauvegarde** : SQLite avec `sync_status = 'pending'`
- ✅ **Synchronisation** : Met à jour la ronde existante en PostgreSQL

### Cas 2 : Ronde Commencée en Offline

- ✅ **ID** : `A-0170-O` (avec `-O`)
- ✅ **Sauvegarde** : SQLite avec `sync_status = 'pending'`
- ✅ **Synchronisation** : Crée une nouvelle ronde en PostgreSQL (ex: `A-0171`)

### Cas 3 : Ronde Commencée en Ligne, Perdue, Recommencée en Offline

- ⚠️ **Attention** : Si l'utilisateur recommence une nouvelle ronde avec le même ID, il y aura conflit
- ✅ **Solution** : Le système génère automatiquement un nouvel ID avec `-O` pour les nouvelles rondes offline

## 🎯 Avantages de cette Approche

1. ✅ **Transparence** : L'utilisateur ne voit pas de différence
2. ✅ **Robustesse** : Les données ne sont jamais perdues
3. ✅ **Flexibilité** : Gère tous les cas (online → offline, offline → online)
4. ✅ **Automatique** : Synchronisation sans intervention manuelle

## 📝 Notes Importantes

- Les rondes qui commencent en ligne et perdent la connexion **gardent leur ID original**
- Les rondes qui commencent en offline **ont le suffixe `-O`**
- La synchronisation automatique **gère les deux cas** intelligemment
- Aucune donnée n'est perdue, même en cas de perte de connexion

---

**Dernière mise à jour :** 21/01/2026
